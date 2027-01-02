import { Service } from '@deepseek-ai/cordis';
import * as cordis from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { AgentToolRegistry, ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline';
import { isAbsolute, join } from 'node:path';
import { isVolatile } from '@deepseek-ai/cosmokit';
import manifest from '../package.json' with { type: 'json' };
import { LiveRouter } from './live-router.js';
import { RouterConfig } from './ui-config.js';
import { compilePluginConfig, configuredTargets, tendencyOf } from './config.js';
import { digest } from './runtime.js';
import { FileJournal } from './journal.js';
import { fail, assertActive } from './errors.js';
import { createAuthorizationReader, parentRouteSnapshot } from './authorization.js';
import { admitted, offered, creationAvailable, createNativeInvoker, nativeSource } from './native-adapter.js';
import { createChildReaders, createLifecycleHandlers, isTerminalErrorCode } from './lifecycle.js';
import { mountGuidance, authorizedChoices } from './guidance.js';
import { mountCatalogRemote, invokeCatalogRemote } from './catalog-remote.js';
import { invokePoolRemote } from './pool-remote.js';
import { PoolTools } from './pool-tools.js';
import { SessionConfig, sessionConfigParameters } from './session-config.js';
import { invokeReviewRemote, reviewProjection, SettingsReviews } from './settings-review.js';
import { assertHostMethods, hostDiagnostic } from './host-compatibility.js';

if (typeof Service.init !== 'symbol' || typeof defineTool !== 'function' || typeof isVolatile !== 'function') {
  fail('HOST_INCOMPATIBLE', 'Missing Cordis or tool registration exports');
}
if (typeof ToolExecutionPipeline !== 'function' || typeof AgentToolRegistry !== 'function') fail('HOST_INCOMPATIBLE', 'Missing DSH pipeline exports');

const targetParameter = {
  type:'object', additionalProperties:false, description:'Exact authorized pool target. Use null only for an explicitly listed no-effort model.',
  properties: {
    provider: {type:'string', required:true}, model: {type:'string', required:true},
    effort: {oneOf:[{type:'string'},{type:'null'}], required:true}
  }
};
const requestParameters = {
  prompt: { type: 'string', required: true, description: 'Complete standalone text task for the child.' },
  description: { type: 'string', required: true, description: 'Brief child task label.' },
  target: { ...targetParameter, required:true },
  policy_revision: { type:'string', required:true, description:'Current revision from delegation_routes or routing guidance. Stale values are rejected.' }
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
    // Cordis rebinds this.ctx for remote calls. Only the settings namespace
    // belongs to the mounting fiber; authorization must use the calling peer.
    this.settingsNamespace = () => ctx.fiber.entry?.options?.id;
    this.configSource=config;
    const dir=ctx.get('profileContext')?.dir;
    this.defaultAuditFile=typeof dir==='string'&&isAbsolute(dir)?join(dir,'delegation-router','audit.jsonl'):undefined;
    const compiled=this.configuration(undefined, {allowInvalidUi:true});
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

  configuration(source, {allowInvalidUi=false}={}) {
    const raw=this.readConfigSource(source);
    let compiled;
    try { compiled=compilePluginConfig(raw); }
    catch (error) {
      // Only mounting and explicit audit recovery may ignore an unreadable UI.
      // Revalidate every deployment field; never write the disabled policy back.
      if (!allowInvalidUi || error?.code!=='INVALID_CONFIG' || !Object.hasOwn(raw,'ui')) throw error;
      const {ui, ...deployment}=raw;
      compiled=compilePluginConfig(deployment);
    }
    const auditFile=compiled.auditFile??this.defaultAuditFile;
    if ((compiled.policy.enabled || auditFile!==undefined) && (typeof auditFile!=='string'||!isAbsolute(auditFile))) {
      fail('AUDIT_PATH','Routing requires an absolute auditFile or an available profileContext directory');
    }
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
    const start=this.manager.run(exec.agent,args,exec);
    try { this.poolTools?.track(start,exec.agent); } catch { /* Optional evidence cannot invalidate a receipt. */ }
    return start.then(result => {
      const after=parentEvidence(exec.agent);
      return {...result,parentRouteBefore:before,parentRouteAfter:after,parentRouteUnchanged:before && after ? JSON.stringify(before)===JSON.stringify(after) : null};
    });
  }

  modelCatalog(signal) { return invokeCatalogRemote(this, signal); }
  poolData(request, signal) { return invokePoolRemote(this, request, signal); }
  reviewSettings(request, signal) { return invokeReviewRemote(this, request, signal); }

  verifyRouting(agent, ui, readAuthorization) {
    const { policy } = compilePluginConfig({ ui });
    const expected = digest(policy);
    const result = { state: 'unverified', expectedRevision: expected, preflighted: false };
    // Disabling rejects new starts immediately. Do not open or discard a
    // journal simply to prove that; old children can still require settlement.
    if (policy.enabled) {
      try { this.manager.ensure(); } catch { /* Report the two revisions independently below. */ }
    }
    const status = this.manager.status();
    result.configuredRevision = status.configuredRevision ?? null;
    result.activeRevision = status.activeRevision ?? null;
    if (status.configurationError || status.enabled !== policy.enabled || status.configuredRevision !== expected) return result;
    if (!policy.enabled) return { ...result, state: 'disabled' };
    if (status.configurationPending || status.activeRevision !== expected) return { ...result, state: 'pending' };
    const choices = authorizedChoices(policy, readAuthorization(agent));
    result.authorizedCount = choices.models.length;
    result.state = result.authorizedCount === configuredTargets(policy).length && !this.runtime?.ledger.isPaused(agent.id) ? 'active' : 'restricted';
    return result;
  }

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
    else if (!state.activeRevision) blocked.push('RUNTIME_NOT_READY');
    if (state.configurationPending && state.switchingBlocked) blocked.push('CONFIG_BUSY');
    if (this.runtime?.ledger.isPaused(agent.id)) blocked.push('RECOVERY_REQUIRED');
    if (!capabilities.nativeSubagentAvailable) blocked.push('NATIVE_TOOL_UNAVAILABLE');
    else if (state.enabled && !capabilities.routedSubagentAvailable) blocked.push('ROUTED_TOOL_UNAVAILABLE');
    let authorizedCount = null;
    if (state.enabled) {
      try {
        const {policy} = this.configuration();
        const choices = authorizedChoices(policy, readAuthorization(agent));
        authorizedCount = choices.models.length;
        if (!authorizedCount) blocked.push('NO_AUTHORIZED_CANDIDATES');
      } catch { blocked.push('AUTHORIZATION_UNAVAILABLE'); }
    }
    return { service: 'mounted', authorizedCount, blocked, preflighted: false };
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
        names.push(...always,'delegation_routes','delegation_insights','delegation_feedback');
        try { if (creationAvailable(offered(ctx.tools, 'subagent', agent))) names.push('routed_subagent'); }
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
    const current = () => {
      try { if (!this.manager.closed) return this.configuration().policy; } catch { /* Invalid: show only diagnostics and settings. */ }
    };
    const visible = (name, policy) => {
      if (always.includes(name)) return true;
      if (!policy?.enabled) return false;
      if (name === 'delegation_feedback') return policy.pool.experience === true;
      return true;
    };
    ctx.tools.include({
      get:(name,agent)=>{
        const tool=registry.get(name,agent);
        if(!tool || agent===undefined)return tool;
        return root(agent) && visible(name,current()) ? tool : undefined;
      },
      getAll:agent=>{
        if(agent===undefined)return registry.getAll();
        if(!root(agent))return [];
        const policy=current();
        return registry.getAll(agent).filter(tool=>visible(tool.name,policy));
      }
    });
    refreshAll();
    ctx.tools.guard(exec=>{
      if(!['subagent','subagent_fork'].includes(exec.name) || !exec.arguments)return;
      const params=exec.definition?.parameters?.properties;
      for(const key of ['cwd','target','candidate_id','role_id','level','provider','model','reasoning_effort','policy_revision']) {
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
      readConfig:()=>this.configuration(),
      readRecoveryConfig:()=>this.configuration(undefined, {allowInvalidUi:true}),
      createJournal:file=>{
        if (!file) fail('AUDIT_PATH','No audit journal path is available');
        return new FileJournal(file);
      },
      resolveModel:(provider,model,signal)=>this.ctx.llm.resolveModelInfo(provider,model,signal),
      readAuthorization, readChildRoute,
      validateOptions:(parent,route)=>{
        const inherited=parentRouteSnapshot(parent);
        if(route.effort===null && inherited.provider===route.provider && inherited.model===route.model && inherited.effort!==null) fail('NULL_EFFORT_INHERITANCE','The native host would inherit a parent effort for this same-route no-effort model; no child was created');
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
    // Volatile UI updates do not remount the service. Only act on the committed
    // snapshot, never during validation, prompt generation or a status read.
    this.ctx.on('app-boot/config-reload', () => {
      if (this.manager.closed) return;
      const state = this.manager.status();
      if (!state.enabled || (state.activeRevision && !state.configurationPending)) return;
      // ensure() can refresh a committed preference even while structural edits are blocked.
      try { this.manager.ensure(); }
      catch (error) {
        if (error?.code !== 'CONFIG_BUSY') hostDiagnostic(this.ctx, 'RUNTIME_NOT_READY', 'Could not activate the saved policy. Check journal ownership and pending work.');
      }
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
    this.ctx.effect(() => mountGuidance(this.ctx,{readConfig:()=>this.configuration(),readAuthorization,registry}), 'delegationRouter.guidance');
    this.ctx.effect(() => () => this.manager.close(), 'delegationRouter.runtime');
    this.poolTools = new PoolTools(this, registry, readAuthorization, this.ctx.get('profileContext')?.dir);
    this.ctx.effect(() => () => this.poolTools.close(), 'delegationRouter.pool');
    // Optional: a CLI or an older projection registry must retain the native
    // approval path even when the conversation Settings surface is absent.
    if (this.ctx.get('typert') && typeof this.ctx.sessionProjections.register === 'function') {
      try {
        const { z } = await import('zod');
        await this.ctx.sessionProjections.register(reviewProjection(z));
        this.settingsReviews = new SettingsReviews();
      } catch { hostDiagnostic(this.ctx, 'REVIEW_UNAVAILABLE', 'Conversation settings review is unavailable.'); }
    }
    const sessionConfig = new SessionConfig({
      llm: this.ctx.llm,
      readAuthorization, verifyRouting: (agent, ui) => this.verifyRouting(agent, ui, readAuthorization),
      reviews: this.settingsReviews,
      // Cordis creates fresh tracing proxies on lookup. Compare backing services,
      // but keep using the traced objects for every operation.
      identity: value => cordis.symbols?.original ? value?.[cordis.symbols.original] ?? value : value,
      accessMode: agent => agent?.session && this.ctx.get('sandboxPolicy')?.resolve({ session: agent.session })?.mode,
      getSettings: () => this.ctx.get('settings'),
      getApproval: () => this.ctx.get('approval'),
      getNamespace: () => this.settingsNamespace(),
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
      description:'Inspect or preview model pools, routing, delegation tendency and shared notes. Show changes, then review in chat for owner save or apply when requested. Pool grants, activation, tendency changes and routing switches always require the owner. No Agent creation.',
      parameters:sessionConfigParameters, output,
      execute:(args,exec)=>sessionConfig.execute(args,exec),
    }));
    registry.register(defineTool({
      name:'router_status',
      description:'Read this step’s tool admission, pool authorization and first-request evidence. No model preflight or Agent creation. With child_id, inspect an owned child’s first request, not subsequent model changes. Unknown is unresolved: inspect before reconciliation, never repeat creation.',
      parameters:{child_id:{type:'string',description:'Optional child Session id returned by routed delegation.'},limit:{type:'integer',description:'Maximum parent-scoped decision cards, 1-100; default 20. Does not open a journal when routing is disabled.'}},output,
      execute:async (args,exec)=>{
        this.assertRoot(exec.agent);
        const state=this.manager.status();
        const capabilities=this.capabilities(exec,registry,state.enabled);
        const health=this.sessionHealth(exec.agent,state,capabilities,readAuthorization);
        const result={pluginVersion:manifest.version,...state,...(state.configuredRevision?{policy_revision:state.configuredRevision}:{}),
          parentRoute:parentEvidence(exec.agent),...capabilities,health,
          decisions:this.poolTools.withAssessments(await this.manager.decisions(exec.agent,{limit:args.limit}),exec),
          evidenceLegend:'selected is policy intent; accepted is a creation receipt; observed is the first child-owned request only. firstRequestMatches is null without evidence. settled is lifecycle end, not verification success; unknown must never be automatically replayed.'};
        if(args.child_id!==undefined) {
          return {...result,childId:args.child_id,observedChildRequestRoute:await readChildRoute(exec.agent,args.child_id,exec.signal)};
        }
        return result;
      }
    }));
    registry.register(defineTool({
      name:'router_reconcile',
      description:'After inspection, settle one accepted, nonresident child from its final persisted turn. Never resumes a child or resolves unknown creation. Settlement is not task success.',
      parameters:{
        child_id:{type:'string',required:true,description:'Exact accepted child Session id.'},
        expected_error_code:{type:'string',description:'Omit for completed turns. Only with explicit approval, require this exact verified terminal error code (e.g. TRANSPORT) and record failure.'}
      },output,
      execute:async (args,exec)=>{
        this.assertRoot(exec.agent);
        if(!args || Object.getPrototypeOf(args)!==Object.prototype || !Object.hasOwn(args,'child_id') ||
           Reflect.ownKeys(args).some(key=>!['child_id','expected_error_code'].includes(key) || !Object.hasOwn(Object.getOwnPropertyDescriptor(args,key),'value'))) fail('INVALID_REQUEST','Expected a child_id and optional expected_error_code');
        const childId=args.child_id, hasCode=Object.hasOwn(args,'expected_error_code');
        const expectedErrorCode=hasCode?args.expected_error_code:undefined;
        if(hasCode && !isTerminalErrorCode(expectedErrorCode)) fail('INVALID_REQUEST','Expected a bounded uppercase error code');
        const evidence=await readCompletion(exec.agent,childId,exec.signal,expectedErrorCode);
        this.assertRoot(exec.agent); exec.signal?.throwIfAborted();
        const sessions=this.ctx.get('sessions');
        if(hasCode && typeof sessions?.get!=='function') fail('CHILD_NOT_SETTLED','Cannot verify child Session residency');
        if(this.ctx.agents.get(childId) || sessions?.get(childId)) fail('CHILD_NOT_SETTLED','Child became resident during reconciliation');
        return this.manager.reconcile(exec.agent.id,childId,evidence,expectedErrorCode);
      }
    }));
    registry.register(defineTool({
      name: 'delegation_routes',
      description: 'List authorized pool targets, capabilities, costs, preferences and the current policy_revision. Listing is not preflight.',
      parameters: {},
      output: {...output, schema:{type:'object',additionalProperties:false,properties:{
        policy_revision:{type:'string'}, delegationTendency:{type:'string'}, models:{type:'array',items:output.schema.properties.selected},
        capabilities:{type:'array',items:{type:'object',additionalProperties:true}}, pool:{type:'object',additionalProperties:true}, eligibility:{type:'string'}
      }}},
      execute: async (args, exec) => {
        this.assertRoot(exec.agent); assertActive(exec.signal);
        if (!args || Object.getPrototypeOf(args) !== Object.prototype || Reflect.ownKeys(args).length) fail('INVALID_REQUEST','delegation_routes takes no arguments');
        if (this.manager.closed) fail('ROUTER_DISABLED','Router has been disposed');
        const {config,revision}=this.manager.snapshot();
        if (!config.policy.enabled) fail('ROUTER_DISABLED','Child router is disabled');
        const authorized = readAuthorization(exec.agent);
        const choices = authorizedChoices(config.policy,authorized);
        this.assertRoot(exec.agent); assertActive(exec.signal);
        return {
          policy_revision: revision, delegationTendency: tendencyOf(config.policy),
          ...choices,
          eligibility: 'No model has been preflighted by this listing. Creation checks only the chosen model and effort against current requirements and host authorization; no fallback.'
        };
      }
    }));
    registry.register(defineTool({
      name: 'routed_subagent',
      description: 'Create a fresh text-only child through the admitted native tool. Reselect only for a new child. Never bypass rejection, scope or authorization. Do not replay unknown outcomes.',
      parameters: requestParameters,
      output,
      execute: (args, exec) => this.runWithParentEvidence(args, exec)
    }));
    for (const definition of this.poolTools.definitions(targetParameter,output)) registry.register(defineTool(definition));
    this.mountRegistry(registry);
    // The browser settings RPC is optional; problems there must not take down routing.
    try { await mountCatalogRemote(this); }
    catch { hostDiagnostic(this.ctx, 'SETTINGS_RPC_UNAVAILABLE', 'Could not mount configuration RPCs; delegation routing is unchanged.'); }
    if (!this.catalogRemoteError) sessionConfig.reviews = undefined;
  }
}

export default SubagentRouterService;
