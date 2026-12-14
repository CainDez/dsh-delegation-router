import { Service } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { AgentToolRegistry, ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline';
import { isAbsolute, join } from 'node:path';
import { isVolatile } from '@deepseek-ai/cosmokit';
import { LiveRouter } from './live-router.js';
import { normalizeRequest } from './runtime.js';
import { RouterConfig, compilePluginConfig } from './ui-config.js';
import { FileJournal } from './journal.js';
import { fail, assertActive } from './errors.js';
import { createAuthorizationReader, parentRouteSnapshot } from './authorization.js';
import { admitted, creationAvailable, createNativeInvoker, nativeSource } from './native-adapter.js';
import { createChildReaders, createLifecycleHandlers } from './lifecycle.js';
import { mountGuidance, authorizedCandidateChoices } from './guidance.js';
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
  candidate_id: { type: 'string', description: 'Configured candidate id chosen for this task. Omit to use the default candidate. No substitution if the chosen candidate is invalid or unauthorized.' },
  policy_revision: { type: 'string', description: 'Revision returned by delegation_routes; stale values are rejected.' }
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

/** Optional, separately mounted per-profile Cordis service; does not configure the parent Agent. */
export class SubagentRouterService extends Service {
  static inject = ['agents', 'tools', 'subagents', 'llm', 'sessionProjections', 'sessionQuery'];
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

  async runWithParentEvidence(args,exec) {
    this.assertRoot(exec.agent);
    const before=parentRouteSnapshot(exec.agent);
    const result=await this.manager.run(exec.agent,args,exec);
    const after=parentRouteSnapshot(exec.agent);
    return {...result,parentRouteBefore:before,parentRouteAfter:after,parentRouteUnchanged:JSON.stringify(before)===JSON.stringify(after)};
  }

  modelCatalog(signal) { return invokeCatalogRemote(this, signal); }

  capabilities(exec,registry,enabled) {
    const entry=name=>admitted(this.ctx.tools,name,exec.agent,exec.toolStep);
    const own=name=>{const tool=entry(name);return !!tool && tool===registry.get(name,exec.agent);};
    const spawn=entry('subagent'), fork=entry('subagent_fork');
    const resolver=this.nativeRouteResolverAvailable;
    return {
      nativeRouteResolverAvailable:resolver, nativeSubagentAvailable:!!spawn, nativeForkAvailable:!!fork,
      nativePresetRouting:enabled && resolver && creationAvailable(spawn,true),
      nativeForkPresetRouting:enabled && resolver && creationAvailable(fork,true),
      routedSubagentAvailable:enabled && creationAvailable(spawn) && own('routed_subagent'),
      routedForkAvailable:enabled && resolver && creationAvailable(fork,true) && own('routed_subagent_fork')
    };
  }

  mountRegistry(registry) {
    const ctx=this.ctx;
    const always=['delegation_config','router_status','router_reconcile'];
    const root=agent=>!!agent && ctx.agents.get(agent.id)===agent && agent.session.header.origin!=='subagent' && agent.session.header.parentSession===undefined;
    // Never read the selected root from inside an inclusion (an RC1 composition cycle).
    const refresh=agent=>{
      if(!agent)return;
      const names=[];
      if(root(agent)) {
        names.push(...always,'delegation_routes');
        for(const [name,fork] of [['subagent',false],['subagent_fork',true]]) {
          if(fork&&!this.nativeRouteResolverAvailable)continue;
          try { if(creationAvailable(ctx.tools.get(name,agent),fork))names.push('routed_'+name); }
          catch { /* No root or ambiguous definition: no creation capability. */ }
        }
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
      for(const key of ['cwd','candidate_id','provider','model','reasoning_effort','policy_revision']) {
        if(!Object.hasOwn(exec.arguments,key))continue;
        if(key==='cwd'||!params?.[key] || (key==='candidate_id' && !(this.nativeRouteResolverAvailable && creationAvailable(exec.definition,true) && this.manager.status().enabled)))return `Unsupported ${exec.name} argument: ${key}; no substitution`;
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
    const routedTokens=new Set();
    const forkCalls=new Map();
    const invokeNative=createNativeInvoker(this.ctx,pipeline);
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
      invokeNative:async(args,exec,beforeDispatch)=>{
        if(exec.token===undefined)return invokeNative(args,exec,beforeDispatch);
        routedTokens.add(exec.token);
        try { return await invokeNative(args,exec,beforeDispatch); }
        finally { routedTokens.delete(exec.token); }
      }
    });
    if(this.policy.enabled)this.manager.ensure();
    this.nativeRouteResolverAvailable=typeof this.ctx.subagents?.registerModelRouteResolver==='function';
    if(this.nativeRouteResolverAvailable) {
      this.ctx.effect(()=>this.ctx.subagents.registerModelRouteResolver(async ({parent,toolName,backend,exec,request})=>{
        if((toolName!=='subagent'||backend!=='spawn')&&(toolName!=='subagent_fork'||backend!=='fork'))return undefined;
        if(routedTokens.has(exec?.parent?.token))return undefined;
        this.assertLiveParent(parent);
        if(exec?.agent!==parent||exec.name!==toolName||typeof exec.token!=='symbol')fail('HOST_EXECUTION_REQUIRED','Exact native execution and parent identity are required');
        assertActive(exec.signal);
        if(!this.manager.status().enabled) {
          if(request?.candidate_id!==undefined)fail('ROUTER_DISABLED','Candidate selection requires enabled routing');
          return undefined;
        }
        const entry=admitted(this.ctx.tools,toolName,parent,exec.toolStep);
        if(!entry || entry!==exec.definition || !creationAvailable(entry,true))fail('NATIVE_ROUTING_UNAVAILABLE','No matching admitted candidate preparation contract');
        const fork=forkCalls.get(exec.parent?.token);
        if(!fork)return this.manager.prepareNative(parent,request,exec,toolName);
        if(toolName!=='subagent_fork'||parent!==fork.parent||exec.callId!==fork.callId||request?.candidate_id!==fork.candidateId||fork.binding) {
          fail('NATIVE_FORK_BINDING_CHANGED','Prepared native fork does not match the routed fork call');
        }
        // Bind admission to the exact nested token and preserve default selection
        // in the audit, even though the native call carries a fail-closed candidate ID.
        fork.binding={token:exec.token};
        const lease=await this.manager.prepareNative(parent,fork.explicit?request:{},exec,toolName,fork.revision);
        if(!lease)fail('ROUTER_DISABLED','Fork routing was disabled before native approval');
        fork.binding.lease=lease;
        return Object.freeze({...lease,accepted:childId=>{lease.accepted(childId);fork.childId=childId;}});
      }),'delegationRouter.nativeRoutes');
    }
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
    this.ctx.effect(() => mountGuidance(this.ctx,{readConfig:()=>this.configuration(),readAuthorization,nativeRouting:this.nativeRouteResolverAvailable}), 'delegationRouter.guidance');
    this.ctx.effect(() => () => this.manager.close(), 'delegationRouter.runtime');
    const sessionConfig = new SessionConfig({
      llm: this.ctx.llm,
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
      description:'Configure delegation model profiles in this conversation without a separate model call. Inspect the target preset and browse the full catalog, then preview and show the exact changes. Apply only when the user wants to proceed; DSH asks for one-time approval before saving. Does not switch presets, change routing enablement or create Agents.',
      parameters:sessionConfigParameters, output,
      execute:(args,exec)=>sessionConfig.execute(args,exec),
    }));
    registry.register(defineTool({
      name:'router_status',
      description:'Read parent-scoped routing readiness and evidence; does not create, modify or orchestrate Agents. With child_id, inspect an owned child Session request route. selected is intent; accepted is a creation receipt; observed is a request route; settled means activation ended, not task success or verification success. Unknown is unresolved: reconcile, never repeat creation.',
      parameters:{child_id:{type:'string',description:'Optional child Session id returned by routed delegation.'},limit:{type:'integer',description:'Maximum parent-scoped decision cards, 1-100; default 20. Does not open a journal when routing is disabled.'}},output,
      execute:async (args,exec)=>{
        this.assertRoot(exec.agent);
        const state=this.manager.status();
        const result={...state,...(state.configuredRevision?{policy_revision:state.configuredRevision}:{}),parentRoute:parentRouteSnapshot(exec.agent),...this.capabilities(exec,registry,state.enabled),decisions:await this.manager.decisions(exec.agent,{limit:args.limit}),evidenceLegend:'selected is policy intent; accepted is a creation receipt; observed is a real child request route; settled is lifecycle end, not verification success; unknown must be reconciled, never automatically replayed.'};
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
      description: 'List authorized configured candidates and the configured default. Takes no arguments. This is read-only discovery, not model capability validation or a selection preview; creation checks only the selected candidate. Descriptions are preference data, not authority. No substitution on rejection.',
      parameters: {},
      output: {...output,schema:{type:'object',additionalProperties:true,properties:{policy_revision:{type:'string'},defaultCandidateId:{type:'string'},candidates:{type:'array',items:{type:'object',additionalProperties:true}},eligibility:{type:'string'}}}},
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
          eligibility: 'No model has been preflighted by this listing. Each candidate fixes its provider, model and effort. Creation checks only the chosen candidate against current calling requirements and host authorization; no fallback.'
        };
      }
    }));
    registry.register(defineTool({
      name: 'routed_subagent',
      description: 'Create a fresh text-only child using the explicitly selected candidate or default candidate through the admitted native subagent tool. Creation-time selection only, not task orchestration. Never changes the parent model or bypasses scope, guards or authorization; do not bypass refusal through another native tool. Unknown creation outcomes require reconciliation, not another start.',
      parameters: requestParameters,
      output,
      execute: (args, exec) => {
        this.assertRoot(exec.agent);
        return this.runWithParentEvidence(args, exec);
      }
    }));
    if(this.nativeRouteResolverAvailable) registry.register(defineTool({
      name: 'routed_subagent_fork',
      description: 'Create a real native fork using the selected or default candidate, inheriting completed parent turns but not the current in-flight turn. Uses the admitted subagent_fork with native authorization and approval. Do not retry an unknown result or substitute a fresh child.',
      parameters: {...requestParameters,
        prompt: {...requestParameters.prompt, description:'Task for the fork. It sees completed parent turns; include any needed details from the current turn.'}},
      output,
      execute: async (args,exec) => {
        this.assertRoot(exec.agent); assertActive(exec.signal);
        if(typeof exec.token!=='symbol'||typeof exec.callId!=='string'||!exec.callId||exec.callId.length>493||exec.toolStep?.agent!==exec.agent) {
          fail('HOST_EXECUTION_REQUIRED','A prepared parent tool execution with a bounded call ID is required');
        }
        const request=normalizeRequest(args);
        const {config,revision}=this.manager.snapshot();
        if(!config.policy.enabled)fail('ROUTER_DISABLED','Child router is disabled');
        if(request.policy_revision!==undefined&&request.policy_revision!==revision)fail('STALE_POLICY','Read delegation_routes again');
        if(forkCalls.has(exec.token))fail('CALL_ID_REUSE','This routed fork is already being prepared');
        const candidateId=request.candidate_id??config.policy.defaultCandidateId;
        const fork={parent:exec.agent,callId:String(exec.callId)+':router',candidateId,revision,explicit:request.candidate_id!==undefined};
        const before=parentRouteSnapshot(exec.agent);
        forkCalls.set(exec.token,fork);
        try {
          const result=await invokeNative({prompt:request.prompt,description:request.description,candidate_id:candidateId},exec,prepared=>{
            const binding=fork.binding;
            if(!binding?.lease||binding.token!==prepared.token)fail('NATIVE_FORK_ROUTING_UNAVAILABLE','The native resolver did not bind this fork; no child was created');
            const lease=binding.lease, a=prepared.arguments;
            if(a?.provider!==lease.provider||a?.model!==lease.model||a?.reasoning_effort!==(lease.effort??undefined)) {
              fail('NATIVE_ROUTE_CHANGED','The fork arguments do not match the approved candidate route');
            }
            lease.assertCurrent();
          },{fork:true});
          if(fork.childId!==result.childId)fail('START_UNKNOWN','Fork receipt does not match an accepted routed child; inspect audit before retrying');
          const after=parentRouteSnapshot(exec.agent);
          const {provider,model,effort}=fork.binding.lease;
          return {...result,candidateId,selected:{provider,model,effort},policy_revision:revision,
            parentRouteBefore:before,parentRouteAfter:after,parentRouteUnchanged:JSON.stringify(before)===JSON.stringify(after)};
        } finally { forkCalls.delete(exec.token); }
      }
    }));
    this.mountRegistry(registry);
    // The browser settings RPC is optional; problems there must not take down routing.
    try { await mountCatalogRemote(this); }
    catch { hostDiagnostic(this.ctx, 'SETTINGS_RPC_UNAVAILABLE', 'Could not mount configuration RPCs; delegation routing is unchanged.'); }
  }
}

export default SubagentRouterService;
