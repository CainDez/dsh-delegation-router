import { Service } from '@deepseek-ai/cordis';
import * as cordis from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { AgentToolRegistry, ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline';
import { isAbsolute, join } from 'node:path';
import { isVolatile } from '@deepseek-ai/cosmokit';
import { LiveRouter } from './live-router.js';
import { RouterConfig } from './ui-config.js';
import { compilePluginConfig } from './config.js';
import { FileJournal } from './journal.js';
import { fail, assertActive } from './errors.js';
import { createAuthorizationReader, parentRouteSnapshot } from './authorization.js';
import { admitted, creationAvailable, createNativeInvoker, nativeSource } from './native-adapter.js';
import { createChildReaders, createLifecycleHandlers } from './lifecycle.js';
import { mountGuidance, authorizedCandidateChoices, authorizedRoleChoices } from './guidance.js';
import { mountCatalogRemote, invokeCatalogRemote } from './catalog-remote.js';
import { SessionConfig, sessionConfigParameters } from './session-config.js';
import { assertHostMethods, hostDiagnostic } from './host-compatibility.js';

if (typeof Service.init !== 'symbol' || typeof defineTool !== 'function' || typeof isVolatile !== 'function') {
  fail('HOST_INCOMPATIBLE', 'Missing Cordis or tool registration exports');
}
if (typeof ToolExecutionPipeline !== 'function' || typeof AgentToolRegistry !== 'function') fail('HOST_INCOMPATIBLE', 'Missing DSH pipeline exports');

const requestParameters = {
  prompt: { type: 'string', required: true, description: 'Complete standalone text task for the child.' },
  description: { type: 'string', required: true, description: 'Brief child task label.' },
  candidate_id: { type: 'string', description: 'Exact candidate ID instead of a role and level. Omit all selectors to use the configured default. No substitution on rejection.' },
  role_id: { type: 'string', description: 'Exact role ID in the current preset. Requires level and policy_revision. Do not combine with candidate_id.' },
  level: { type: 'integer', description: 'Task difficulty for this role, starting at 1. Not model reasoning effort.' },
  policy_revision: { type: 'string', description: 'Current revision from delegation_routes or routing guidance. Required for role selection; stale values are rejected.' }
};
const output = {
  schema: {
    type: 'object', additionalProperties: true, properties: {
      kind: { type: 'string' },
      name: { type: 'string', description: 'Native model-facing child name; not a Session id.' },
      childId: { type: 'string', description: 'Verified durable child Session id for audit, status and reconciliation.' },
      policy_revision: { type: 'string' },
      decisionId: { type: 'string' },
      routingReason: { type: 'string' },
      roleId: { type: 'string' },
      level: { type: 'integer' },
      selected: { type: 'object', additionalProperties: false, properties: {
        provider: { type: 'string', required: true },
        model: { type: 'string', required: true },
        effort: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true }
      } },
      candidateId: { type: 'string' }
    }
  },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
};

// Observability is best-effort. In particular, losing the parent after dispatch
// must not turn an accepted child into an apparent failure. Authorization and
// pre-dispatch checks below still read the live route independently.
function parentEvidence(agent) {
  try {
    const route=parentRouteSnapshot(agent);
    return route.provider && route.model ? route : null;
  } catch { return null; }
}

/** Optional, separately mounted per-profile Cordis service; does not configure the parent Agent. */
export class SubagentRouterService extends Service {
  static inject = ['agents', 'tools', 'llm', 'sessionProjections', 'sessionQuery'];
  static Config = RouterConfig;

  constructor(ctx, config) {
    super(ctx, 'delegationRouter');
    this.configSource=config;
    const dir=ctx.get('profileContext')?.dir;
    this.defaultAuditFile=typeof dir==='string'&&isAbsolute(dir)?join(dir,'delegation-router','audit.jsonl'):undefined;
    const compiled=this.configuration();
    this.policy=compiled.policy;this.auditFile=compiled.auditFile;
  }

  readConfigSource(source=this.configSource) {
    const raw={};
    for(const key of Reflect.ownKeys(source??{})) {
      const descriptor=Object.getOwnPropertyDescriptor(source,key);
      if(typeof key!=='string'||!('value' in descriptor)||!descriptor.enumerable)fail('INVALID_CONFIG','Invalid plugin configuration descriptor');
      const value=descriptor.value;
      Object.defineProperty(raw,key,{value:key==='ui'&&isVolatile(value)?value.get():value,enumerable:true});
    }
    return raw;
  }

  configuration(source) {
    const compiled=compilePluginConfig(this.readConfigSource(source));
    const auditFile=compiled.auditFile??this.defaultAuditFile;
    if(compiled.policy.enabled&&(typeof auditFile!=='string'||!isAbsolute(auditFile)))fail('AUDIT_PATH','Enabled routing requires an absolute auditFile or an available profileContext directory');
    return {...compiled,...(auditFile===undefined?{}:{auditFile})};
  }

  get runtime(){return this.manager?.runtime;}

  assertLiveParent(agent) {
    if (!agent || this.ctx.agents.get(agent.id) !== agent) fail('HOST_EXECUTION_REQUIRED', 'An exact live parent Agent is required');
  }

  assertRoot(agent) {
    this.assertLiveParent(agent);
    if (agent.session.header.origin === 'subagent' || agent.session.header.parentSession !== undefined) fail('ROOT_ONLY', 'Routing tools are root-only');
  }

  runWithParentEvidence(args,exec) {
    this.assertRoot(exec.agent);
    const before=parentEvidence(exec.agent);
    return this.manager.run(exec.agent,args,exec).then(result => {
      const after=parentEvidence(exec.agent);
      return {...result,parentRouteBefore:before,parentRouteAfter:after,parentRouteUnchanged:before && after ? JSON.stringify(before)===JSON.stringify(after) : null};
    });
  }

  modelCatalog(signal) { return invokeCatalogRemote(this, signal); }

  capabilities(exec,registry,enabled) {
    const entry=name=>admitted(this.ctx.tools,name,exec.agent,exec.toolStep);
    const own=name=>{const tool=entry(name);return !!tool && tool===registry.get(name,exec.agent);};
    const spawn=entry('subagent'), fork=entry('subagent_fork');
    return {
      nativeSubagentAvailable: !!spawn, nativeForkAvailable: !!fork,
      nativePresetRouting: false, nativeForkPresetRouting: false, routedForkAvailable: false,
      routedSubagentAvailable: enabled && creationAvailable(spawn) && own('routed_subagent')
    };
  }

  // Never open the audit journal, preflight a model, or grant a route from a
  // diagnostic. The caller's captured ToolStep, not the settings page, owns admission.
  sessionHealth(agent, state, capabilities, readAuthorization) {
    const blocked = [];
    if (state.configurationError) blocked.push('INVALID_CONFIG');
    else if (!state.enabled) blocked.push('ROUTER_DISABLED');
    if (state.configurationPending && state.switchingBlocked) blocked.push('CONFIG_BUSY');
    if (this.runtime?.ledger.isPaused(agent.id)) blocked.push('RECOVERY_REQUIRED');
    if (!capabilities.nativeSubagentAvailable) blocked.push('NATIVE_TOOL_UNAVAILABLE');
    else if (state.enabled && !capabilities.routedSubagentAvailable) blocked.push('ROUTED_TOOL_UNAVAILABLE');
    let authorizedCount = null, defaultAuthorized = null;
    if (state.enabled) {
      try {
        const {policy} = this.configuration();
        const candidates = authorizedCandidateChoices(policy, readAuthorization(agent));
        authorizedCount = candidates.length;
        defaultAuthorized = candidates.some(candidate => candidate.id === policy.defaultCandidateId);
        if (!authorizedCount) blocked.push('NO_AUTHORIZED_CANDIDATES');
      } catch { blocked.push('AUTHORIZATION_UNAVAILABLE'); }
    }
    return { service: 'mounted', authorizedCount, defaultAuthorized, blocked, preflighted: false };
  }

  mountRegistry(registry) {
    const ctx=this.ctx;
    const always=['delegation_config','router_status','router_reconcile'];
    const root=agent=>!!agent && ctx.agents.get(agent.id)===agent && agent.session.header.origin!=='subagent' && agent.session.header.parentSession===undefined;
    // Never read the selected root from inside an inclusion.
    const refresh=agent=>{
      if(!agent)return;
      const names=[];
      if(root(agent)) {
        names.push(...always,'delegation_routes');
        try { if (creationAvailable(ctx.tools.get('subagent', agent))) names.push('routed_subagent'); }
        catch { /* No root or ambiguous definition: no creation capability. */ }
      }
      registry.set(agent,names);
    };
    const refreshAll=()=>{for(const agent of ctx.agents.list())refresh(agent);};
    ctx.on('agent/created',({agent})=>{refresh(agent);});
    ctx.on('agent-preset/selected',id=>refresh(ctx.agents.get(id)));
    ctx.on('tools/change',refreshAll);
    // The volatile UI value may commit after internal/config. Filter at lookup
    // too, so a disabled switch immediately withdraws old step declarations.
    ctx.tools.include({
      get:(name,agent)=>{
        const tool=registry.get(name,agent);
        if(!tool || agent===undefined)return tool;
        return root(agent) && (always.includes(name)||this.manager.status().enabled) ? tool : undefined;
      },
      getAll:agent=>{
        if(agent===undefined)return registry.getAll();
        if(!root(agent))return [];
        const entries=registry.getAll(agent);
        return this.manager.status().enabled ? entries : entries.filter(tool=>always.includes(tool.name));
      }
    });
    refreshAll();
    ctx.tools.guard(exec=>{
      if(!['subagent','subagent_fork'].includes(exec.name) || !exec.arguments)return;
      const params=exec.definition?.parameters?.properties;
      for(const key of ['cwd','candidate_id','role_id','level','provider','model','reasoning_effort','policy_revision']) {
        if(!Object.hasOwn(exec.arguments,key))continue;
        if (!params?.[key]) return `Unsupported ${exec.name} argument: ${key}; no substitution`;
      }
    });
  }

  async [Service.init]() {
    // Fail before opening a journal, publishing tools or registering settings RPCs.
    assertHostMethods(this.ctx, 'Context', ['get', 'on', 'effect']);
    assertHostMethods(this.ctx.agents, 'agents', ['get','list']);
    assertHostMethods(this.ctx.tools, 'tools', ['include','get','getAll','guard','checkGuards']);
    assertHostMethods(this.ctx.llm, 'llm', ['resolveModelInfo', 'resolveCallConfig']);
    assertHostMethods(this.ctx.sessionQuery, 'sessionQuery', ['observeSession']);
    assertHostMethods(this.ctx.sessionProjections, 'sessionProjections', ['getProjections']);
    const registry=new AgentToolRegistry();
    assertHostMethods(registry,'AgentToolRegistry',['register','set','get','getAll']);
    const pipeline=new ToolExecutionPipeline(this.ctx,nativeSource(this.ctx.tools,registry));
    assertHostMethods(pipeline, 'ToolExecutionPipeline', ['prepare', 'dispatch', 'complete']);
    const authorizationOf=createAuthorizationReader(this.ctx);
    const readAuthorization=parent=>{this.assertLiveParent(parent);return authorizationOf(parent);};
    const sessionReaders={getAgent:id=>this.ctx.agents.get(id),getSession:id=>this.ctx.get('sessions')?.get(id)};
    const {readChildRoute,readChildOwner,readCompletion}=createChildReaders({observeSession:(id,options)=>this.ctx.sessionQuery.observeSession(id,options)});
    this.manager=new LiveRouter({
      readConfig:()=>this.configuration(),createJournal:file=>new FileJournal(file),
      resolveModel:(provider,model,signal)=>this.ctx.llm.resolveModelInfo(provider,model,signal),
      readAuthorization, readChildRoute,
      validateOptions:(parent,route)=>{
        const inherited=parentRouteSnapshot(parent);
        if(route.effort===null && inherited.provider===route.provider && inherited.model===route.model && inherited.effort!==null) fail('NULL_EFFORT_INHERITANCE','The native host would inherit a parent effort for this same-route no-effort candidate; no child was created');
      },
      preflight:(options,signal)=>this.ctx.llm.resolveCallConfig(options,signal),
      invokeNative: createNativeInvoker(this.ctx, pipeline)
    });
    if(this.policy.enabled)this.manager.ensure();
    this.ctx.on('internal/config',(fiber,next)=>{
      const raw=next();
      if(fiber!==this.ctx.fiber)return raw;
      const candidate=this.configuration(RouterConfig(raw));
      this.manager.validateUpdate(candidate);
      return raw;
    });
    const lifecycle=createLifecycleHandlers({
      ...sessionReaders, readChildOwner, settle:(pid,childId,evidence)=>this.manager.settle(pid,childId,evidence),
      onError:(error,pid)=>{
        if(pid)this.runtime?.ledger.pause(pid);
        try { this.ctx.logger.error('delegationRouter lifecycle settlement failed; parent routing paused when identified', error); } catch {}
      }
    });
    this.ctx.on('subagent/start',lifecycle.start);
    this.ctx.on('subagent/end',lifecycle.end);
    this.ctx.effect(()=>()=>lifecycle.clear(), 'delegationRouter.lifecycle');
    this.ctx.effect(() => mountGuidance(this.ctx,{readConfig:()=>this.configuration(),readAuthorization}), 'delegationRouter.guidance');
    this.ctx.effect(() => () => this.manager.close(), 'delegationRouter.runtime');
    const sessionConfig = new SessionConfig({
      llm: this.ctx.llm,
      // Cordis creates fresh tracing proxies on lookup. Compare backing services,
      // but keep using the traced objects for every operation.
      identity: value => cordis.symbols?.original ? value?.[cordis.symbols.original] ?? value : value,
      accessMode: agent => agent?.session && this.ctx.get('sandboxPolicy')?.resolve({ session: agent.session })?.mode,
      getSettings: () => this.ctx.get('settings'),
      getApproval: () => this.ctx.get('approval'),
      getNamespace: () => this.ctx.fiber.entry?.options?.id,
      readLiveUi: () => this.readConfigSource().ui,
      assertCaller: exec => {
        this.assertRoot(exec?.agent);
        const principal = this.ctx.invocation?.peer?.principal;
        if (principal && principal.kind !== 'owner') fail('CONFIG_OWNER_REQUIRED', 'Profile configuration cannot be managed through a non-owner remote invocation.');
      },
    });
    this.ctx.effect(() => () => sessionConfig.close(), 'delegationRouter.sessionConfig');
    registry.register(defineTool({
      name:'delegation_config',
      description:'Configure delegation model profiles and optional per-role difficulty levels without a separate model call. Inspect the preset, browse the catalog for model changes, then preview and show the exact changes. Preview roles alone to preserve profiles and default. Apply only when the user wants to proceed. Requires host Full access or one-time approval. Does not switch presets, change routing enablement or create Agents.',
      parameters:sessionConfigParameters, output,
      execute:(args,exec)=>sessionConfig.execute(args,exec),
    }));
    registry.register(defineTool({
      name:'router_status',
      description:'Read this step’s tool admission, preset authorization and first-request evidence. No model preflight or Agent creation. With child_id, inspect an owned child’s first request, not subsequent model changes. Unknown is unresolved: inspect before reconciliation, never repeat creation.',
      parameters:{child_id:{type:'string',description:'Optional child Session id returned by routed delegation.'},limit:{type:'integer',description:'Maximum parent-scoped decision cards, 1-100; default 20. Does not open a journal when routing is disabled.'}},output,
      execute:async (args,exec)=>{
        this.assertRoot(exec.agent);
        const state=this.manager.status();
        const capabilities=this.capabilities(exec,registry,state.enabled);
        const health=this.sessionHealth(exec.agent,state,capabilities,readAuthorization);
        const result={...state,...(state.configuredRevision?{policy_revision:state.configuredRevision}:{}),
          parentRoute:parentEvidence(exec.agent),...capabilities,health,
          decisions:await this.manager.decisions(exec.agent,{limit:args.limit}),
          evidenceLegend:'selected is policy intent; accepted is a creation receipt; observed is the first child-owned request only. firstRequestMatches is null without evidence. settled is lifecycle end, not verification success; unknown must never be automatically replayed.'};
        if(args.child_id!==undefined) {
          return {...result,childId:args.child_id,observedChildRequestRoute:await readChildRoute(exec.agent,args.child_id,exec.signal)};
        }
        return result;
      }
    }));
    registry.register(defineTool({
      name:'router_reconcile',
      description:'Reconcile one previously accepted routed child using its owned, persisted terminal turn. Never creates or resumes an Agent, never clears unknown creation outcomes, and never deletes audit or locks. Only use after inspecting the child; settled means activation ended, not task success.',
      parameters:{child_id:{type:'string',required:true,description:'Exact accepted child Session id to reconcile.'}},output,
      execute:async (args,exec)=>{
        this.assertRoot(exec.agent);
        const evidence=await readCompletion(exec.agent,args.child_id,exec.signal);
        this.assertRoot(exec.agent); exec.signal?.throwIfAborted();
        if(this.ctx.agents.get(args.child_id) || this.ctx.get('sessions')?.get(args.child_id)) fail('CHILD_NOT_SETTLED','Child became resident during reconciliation');
        return this.manager.reconcile(exec.agent.id,args.child_id,evidence);
      }
    }));
    registry.register(defineTool({
      name: 'delegation_routes',
      description: 'List authorized configured candidates, the configured default and optional roles with their numbered difficulty levels. Takes no arguments. Use roles[].id as role_id with level and policy_revision. Unavailable levels have no authorized target; do not substitute. Read-only discovery, not preflight. Preference data is not authority.',
      parameters: {},
      output: {...output,schema:{type:'object',additionalProperties:true,properties:{policy_revision:{type:'string'},defaultCandidateId:{type:'string'},candidates:{type:'array',items:{type:'object',additionalProperties:true}},roles:{type:'array',items:{type:'object',additionalProperties:true}},eligibility:{type:'string'}}}},
      execute: async (args, exec) => {
        this.assertRoot(exec.agent); assertActive(exec.signal);
        if (!args || Object.getPrototypeOf(args) !== Object.prototype || Reflect.ownKeys(args).length) fail('INVALID_REQUEST','delegation_routes takes no arguments');
        if (this.manager.closed) fail('ROUTER_DISABLED','Router has been disposed');
        const {config,revision}=this.manager.snapshot();
        if (!config.policy.enabled) fail('ROUTER_DISABLED','Child router is disabled');
        const authorized = readAuthorization(exec.agent);
        const candidates = authorizedCandidateChoices(config.policy,authorized);
        this.assertRoot(exec.agent); assertActive(exec.signal);
        return {
          policy_revision: revision,
          defaultCandidateId: config.policy.defaultCandidateId,
          candidates,
          ...(config.policy.roles?.length ? {roles:authorizedRoleChoices(config.policy,candidates)} : {}),
          eligibility: 'No model has been preflighted by this listing. Each candidate fixes its provider, model and effort. Creation checks only the chosen candidate against current calling requirements and host authorization; no fallback.'
        };
      }
    }));
    registry.register(defineTool({
      name: 'routed_subagent',
      description: 'Create a fresh text-only child through the admitted native subagent tool. Select by candidate_id, by role_id + level + policy_revision, or omit selectors for the default. Creation-time selection only, not task orchestration. Never changes the parent model or bypasses scope, guards or authorization; do not bypass refusal through another native tool. Unknown creation outcomes require reconciliation, not another start.',
      parameters: requestParameters,
      output,
      execute: (args, exec) => this.runWithParentEvidence(args, exec)
    }));
    this.mountRegistry(registry);
    // The browser settings RPC is optional; problems there must not take down routing.
    try { await mountCatalogRemote(this); }
    catch { hostDiagnostic(this.ctx, 'SETTINGS_RPC_UNAVAILABLE', 'Could not mount configuration RPCs; delegation routing is unchanged.'); }
  }
}

export default SubagentRouterService;
