import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdir, mkdtemp, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { registryModule } from './registry-fixture.js';
import { singlePool, target } from './pool-fixture.js';

const schemaStub = 'const node = new Proxy(function(){return node},{get(){return node},apply(_target,receiver,args){return receiver===undefined && args[0] && typeof args[0]==="object" ? args[0] : node}}); export default node; export const z=node;';
const modules = {
  '@deepseek-ai/cordis': 'export class Service { static init=Symbol.for("router-test-init"); constructor(ctx,name){this.ctx=ctx; ctx.services.set(name,this);} }',
  '@deepseek-ai/schemastery': schemaStub,
  '@deepseek-ai/cosmokit': 'export const isVolatile=x=>!!x&&x.__volatile===true;',
  '@deepseek-ai/dsh-subagent': 'export {};',
  '@deepseek-ai/dsh-tools': 'export function defineTool(o){const check=s=>{if(!s||typeof s!=="object")return;if(Object.hasOwn(s,"required")&&s.required!==true)throw Error("required must be true or absent");for(const v of Object.values(s))check(v)};check(o.parameters);check(o.output.schema);if(!o.output || !o.output.schema || typeof o.output.render!=="function")throw Error("real output contract required");if(o.parameters.type)throw Error("implicit property map required");return {...o,parameters:{type:"object",properties:o.parameters}};}',
  '@deepseek-ai/dsh-tools/pipeline': registryModule+'export class ToolExecutionPipeline { constructor(ctx,source){this.ctx=ctx;this.source=source;} async prepare(input){input.definition=this.source.get(input.name,input.agent,input.toolStep);this.ctx.stages.push("prepare");this.ctx.lastInput=input;await this.ctx.beforePrepared?.(input);return this.ctx.denied?{kind:"post-result",exec:input,result:{isError:true,error:{message:"guard denied"},content:[]}}:{kind:"dispatch",exec:input};} async dispatch(exec){this.ctx.stages.push("dispatch");try{return {kind:"post-result",result:{isError:false,value:await this.ctx.nativeBody(exec.arguments,exec),content:[{type:"text",text:"native rendered"}]}};}catch(error){return {kind:"post-result",result:{isError:true,error:{message:error.message},content:[]}};}} async complete(exec,outcome){this.ctx.stages.push("complete");await this.ctx.completeHook?.();return this.ctx.mapResult?this.ctx.mapResult(outcome.result):outcome.result;} }'
};
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (Object.hasOwn(modules, specifier)) return { url: 'data:text/javascript,' + encodeURIComponent(modules[specifier]), shortCircuit: true };
  return next(specifier, context);
} });
after(() => hooks.deregister());
const { default: RouterService } = await import('../src/plugin.js');
const { createAuthorizationReader } = await import('../src/authorization.js');
const { createNativeInvoker, nativeSource } = await import('../src/native-adapter.js');
const init = Symbol.for('router-test-init');
const directory = await mkdtemp(path.join(tmpdir(), 'dsh-router-host-'));
const allEffects = [];
after(async () => {
  for (const effects of allEffects) for (const dispose of effects) dispose();
  await rm(directory, { recursive: true, force: true });
});
let sequence = 0;
const metadata = { inputModalities: ['text'], contextWindow: 200000, reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'low' } };
const poolLow = target('m','low');
const poolHigh = target('m','high');
const note = { provider:'p', model:'m', description:'Fast route' };
function makeHost({ native = true, authorized = null, extraModels = [] } = {}) {
  const events = [], handlers = new Map(), services = new Map(), definitions = new Map(), effects = [];
  allEffects.push(effects);
  const parent = {
    id: 'parent', options: Object.freeze({ provider: 'created', model: 'stale' }),
    model: { current: () => ({ provider: 'p', model: 'm' }) },
    session: { header: Object.freeze({ origin: 'interactive' }), requestHeader: () => ({ config: { provider: 'previous', model: 'old' } }), append(type, data) { events.push({ type, data }); } }
  };
  const sessions=new Map([['child',{id:'child',header:{origin:'subagent',parentSession:parent.id},requestHeader:()=>undefined}]]);
  services.set('sessions',{get:id=>sessions.get(id)});
  services.set('subagentModelSelection',{allowedRoutes:()=>authorized??undefined});
  const nativeDefinition = { output: { schema: { type: 'object', required: ['kind', 'name'], properties: { kind: { type: 'string', const: 'activation' }, name: { type: 'string' } } } }, execute() { throw Error('must never call raw execute'); } };
  nativeDefinition.name='subagent';
  nativeDefinition.parameters={type:'object',properties:Object.fromEntries(['provider','model','reasoning_effort','name'].map(key=>[key,{type:'string'}]))};
  const ctx = {
    services, stages: [], metadataLookups: 0, preflights: [], events,
    logger: { error: (...args) => events.push({ type: "logger/error", args }) },
    agents: { list:()=>[parent],get: id => id === parent.id ? parent : undefined },
    get: name => services.get(name),
    tools: {
      include(source) { this.source=source; for(const definition of source.getAll())definitions.set(definition.name,{definition}); },
      get(name, agent) { return native && name === 'subagent' ? nativeDefinition : this.source?.get(name,agent); },
      getAll(agent){return this.source.getAll(agent);},guard(fn){this.check=fn;},checkGuards(){}
    },
    subagents: {}, catalog: [],
    sessionQuery:{async observeSession(id){
      if(id===parent.id)return {header:{id:parent.id},projections:{asOfSeq:1,meta:{subagentCatalog:{seq:1,registered:true,error:false}},values:{subagentCatalog:ctx.catalog}},[Symbol.dispose](){}};
      const session=services.get('sessions')?.get(id);
      if(!session)throw Object.assign(Error('Unknown child'),{code:'CHILD_SCOPE'});
      return {source:'live',header:{id:session.id,...session.header},inheritedEventCount:0,get events(){const config=session.requestHeader?.()?.config;return session.events??(config?[{seq:0,type:'request/header',data:{header:{config}}}]:[]);},[Symbol.dispose](){}};
    }},
    llm: {
      async resolveModelInfo(provider, id, signal) { signal.throwIfAborted(); ctx.metadataLookups++; return metadata; },
      async resolveCallConfig(options, signal) { signal?.throwIfAborted(); ctx.preflights.push(options); return options; }
    },
    sessionProjections: { getProjections(){} },
    on(name, fn) { handlers.set(name, fn); },
    effect(fn) { effects.push(fn()); },
    nativeBody: async args => {ctx.catalog.push({id:'child',name:args.name});return {kind:'activation',name:args.name};}
  };
  const ui = singlePool({ enabled:true, targets:[poolLow,...extraModels], capabilities:[note] });
  const config = { ui, auditFile: path.join(directory, 'audit-' + ++sequence + '.jsonl') };
  const exec = { agent: parent, token: Symbol(), toolStep: {agent:parent,declares:entry=>entry===nativeDefinition||entry===definitions.get(entry.name)?.definition}, callId: 'call-' + sequence, rootCallId: 'root', signal: new AbortController().signal, deferContext() {}, concludeTurn() {} };
  return { ctx, parent, config, exec, definitions, handlers, effects, events, services, sessions, nativeDefinition };
}
const request = { prompt: 'Independent useful work', description: 'Do useful work' };
async function routeRequest(h, target = poolLow) {
  const {policy_revision} = await h.definitions.get('delegation_routes').definition.execute({}, h.exec);
  return {...request, target, policy_revision};
}

test('Tool admission follows agent identity, captured declarations, changes and PTC-only roots',async()=>{
  const h=makeHost(), service=new RouterService(h.ctx,h.config);await service[init]();
  const tools=h.ctx.tools,lookup=tools.get.bind(tools),status=h.definitions.get('router_status').definition;
  assert.equal((await status.execute({},h.exec)).routedSubagentAvailable,true);
  const child={...h.parent,id:'child',session:{header:{origin:'subagent',parentSession:h.parent.id}}};
  h.ctx.agents.get=id=>id===child.id?child:h.parent;
  h.handlers.get('agent/created')({agent:child});
  assert.deepEqual(tools.getAll(child),[]);assert.deepEqual(tools.getAll({...h.parent}),[]);
  for(const toolStep of [undefined,{...h.exec.toolStep,agent:child},{...h.exec.toolStep,declares:()=>false}]){
    const exec={...h.exec,toolStep};assert.equal((await status.execute({},exec)).routedSubagentAvailable,false);
    await assert.rejects(createNativeInvoker(h.ctx,{})(request,exec),{definitelyNotStarted:true});
  }
  tools.get=(name,agent)=>name==='subagent'?undefined:name==='run_code'?{name}:lookup(name,agent);
  h.handlers.get('tools/change')();assert.equal(tools.get('routed_subagent',h.parent),undefined);
  assert.equal((await status.execute({},h.exec)).nativeSubagentAvailable,false);
  tools.get=lookup;h.handlers.get('tools/change')();assert.ok(tools.get('routed_subagent',h.parent));
  assert.deepEqual(h.ctx.stages,[]);
});

test('program admission requires the exact root, registration, live and pinned identities',async()=>{
  const h=makeHost(), {tools}=h.ctx, {parent,nativeDefinition}=h;
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const status=tools.get('router_status',parent), program={name:'run_code'};
  const wrapper={name:'run_code',origin:program};
  const lookup=tools.get.bind(tools);
  const step={agent:parent,declares:tool=>tool===wrapper};
  tools.get=(name,agent)=>name==='run_code' && agent===parent ? wrapper : undefined;
  tools.getRegistration=(name,agent)=>agent===parent ? lookup(name,agent) : undefined;
  const live=()=>[nativeDefinition,...tools.getAll(parent)];
  const pinned=live();
  const root={get:()=>program,declaredBy:s=>s===step,bindings:(a,s)=>a!==parent ? [] : s ? pinned : live()};
  tools.selectBaseRoot=a=>a===parent ? root : undefined;
  h.handlers.get('tools/change')();
  const available=async(toolStep=step)=>(await status.execute({},{...h.exec,toolStep})).routedSubagentAvailable;
  assert.equal(await available(),true);
  assert.equal(await available({...step}),false);
  assert.equal(await available({...step,agent:{...parent}}),false);
  wrapper.origin=wrapper;assert.equal(await available(),false);wrapper.origin=program;
  pinned[0]={...nativeDefinition};assert.equal(await available(),false);pinned[0]=nativeDefinition;
  const routed=pinned.findIndex(t=>t.name==='routed_subagent');
  pinned[routed]={...pinned[routed]};assert.equal(await available(),false);
  pinned[routed]=lookup('routed_subagent',parent);assert.equal(await available(),true);
  root.bindings=(a,s)=>s ? pinned : live().slice(1);assert.equal(await available(),false);
  root.bindings=()=>pinned;tools.getRegistration=()=>undefined;assert.equal(await available(),false);
  tools.getRegistration=lookup;tools.selectBaseRoot=()=>{throw Error('disposed');};
  assert.equal(await available(),false);assert.deepEqual(h.ctx.stages,[]);
});

test('native calls never use the pool, even when a host advertises a custom resolver',async()=>{
  const h=makeHost();h.ctx.subagents.registerModelRouteResolver=()=>assert.fail('must not install a resolver');
  const fork={...h.nativeDefinition,name:'subagent_fork'};
  const get=h.ctx.tools.get.bind(h.ctx.tools);
  h.ctx.tools.get=(name,agent)=>name===fork.name?fork:get(name,agent);
  h.exec.toolStep.declares=()=>true;
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const status=await get('router_status',h.parent).execute({},h.exec);
  assert.equal(Object.hasOwn(status,'nativeRouteResolverAvailable'),false);assert.equal(status.nativePresetRouting,false);
  assert.equal(status.nativeForkAvailable,true);assert.equal(status.nativeForkPresetRouting,false);
  assert.equal(status.routedForkAvailable,false);assert.equal(get('routed_subagent_fork',h.parent),undefined);
  h.config.ui.enabled=false;assert.equal(get('routed_subagent',h.parent),undefined);
  const check=args=>h.ctx.tools.check({name:'subagent',definition:h.nativeDefinition,arguments:args});
  assert.equal(check(request),undefined);assert.equal(check({...request,provider:'p',model:'m'}),undefined);
  for(const key of ['cwd','target','candidate_id','policy_revision','role_id','level'])assert.match(check({...request,[key]:'bad'}),/Unsupported/);
  h.nativeDefinition.parameters.properties.cwd={type:'string'};
  assert.equal(check({...request,cwd:'native-owned'}),undefined);
});

test('stopped, stale or unregistered catalogs and an obsolete token refuse before native prepare',async()=>{
  for(const meta of [{registered:false},{error:true},{seq:0},{seq:undefined}]){
    const h=makeHost(),observe=h.ctx.sessionQuery.observeSession;
    h.ctx.sessionQuery.observeSession=async id=>{const s=await observe(id);Object.assign(s.projections.meta.subagentCatalog,meta);return s;};
    await assert.rejects(createNativeInvoker(h.ctx,{})(request,h.exec),{code:'NATIVE_IDENTITY_UNAVAILABLE',definitelyNotStarted:true});
    await assert.rejects(createNativeInvoker(h.ctx,{})(request,{...h.exec,token:{}}),{code:'HOST_EXECUTION_REQUIRED'});
  }
});

test('guard short circuit mapped to apparent success cannot count as acceptance',async()=>{
  const h=makeHost(), service=new RouterService(h.ctx,h.config);await service[init]();
  h.ctx.denied=true;h.ctx.mapResult=()=>({isError:false,value:{kind:'activation',name:h.ctx.lastInput.arguments.name}});
  await assert.rejects(h.ctx.tools.get('routed_subagent',h.parent).execute(await routeRequest(h),h.exec),{code:'NATIVE_DELEGATION_FAILED',definitelyNotStarted:true});
  assert.deepEqual(h.ctx.stages,['prepare','complete']);assert.deepEqual(service.runtime.journal.load().map(r=>r.status),['intent','rejected']);
});

test('rejects a replaced live parent and changed settings after asynchronous native preparation',async()=>{
  for(const replace of [true,false]){
    const h=makeHost(),service=new RouterService(h.ctx,h.config);await service[init]();
    h.ctx.beforePrepared=async()=>{await Promise.resolve();if(replace)h.ctx.agents.get=()=>({...h.parent});
      else h.services.set('subagentModelSelection',{allowedRoutes:()=>[{provider:'other',model:'route'}]});};
    await assert.rejects(h.ctx.tools.get('routed_subagent',h.parent).execute(await routeRequest(h),h.exec),{definitelyNotStarted:true});
    assert.deepEqual(h.ctx.stages,['prepare','complete']);assert.deepEqual(service.runtime.journal.load().map(r=>r.status),['intent','rejected']);
  }
});

test('delegation advice changes the policy revision but never authorizes, probes or starts a target',async()=>{
  const h=makeHost(),service=new RouterService(h.ctx,h.config);await service[init]();
  const call=(name,args={})=>h.definitions.get(name).definition.execute(args,h.exec);
  const original=await call('delegation_routes'); assert.equal(original.delegationTendency,'autonomous');
  h.config.ui.delegationTendency='proactive';
  const listing=await call('delegation_routes'), status=await call('router_status');
  assert.equal(status.configuredDelegationTendency,'proactive'); assert.equal(listing.delegationTendency,'proactive');
  assert.notEqual(listing.policy_revision,original.policy_revision); assert.equal(status.configuredRevision,listing.policy_revision);
  assert.deepEqual(listing.models,original.models); assert.deepEqual(listing.pool,original.pool);
  await assert.rejects(call('routed_subagent',{...request,target:original.models[0],policy_revision:original.policy_revision}),{code:'STALE_POLICY'});
  assert.equal(h.ctx.metadataLookups,0); assert.equal(h.ctx.preflights.length,0); assert.deepEqual(h.ctx.stages,[]);
});

test('pool discovery and dispatch ignore stale parent creation options',async()=>{
  const h=makeHost();h.config.ui.configs[0].pool.targets=[poolHigh];
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const listing=await h.definitions.get('delegation_routes').definition.execute({},h.exec);
  assert.deepEqual(listing.models,[poolHigh]);assert.equal(h.ctx.metadataLookups,0);assert.equal(h.ctx.preflights.length,0);
  assert.deepEqual(listing.pool.targets,[{...poolHigh,enabled:true}]);
  const result=await h.definitions.get('routed_subagent').definition.execute({...request,target:listing.models[0],policy_revision:listing.policy_revision},h.exec);
  assert.deepEqual(result.selected,{provider:'p',model:'m',effort:'high'});assert.equal(result.parentRouteUnchanged,true);
  assert.equal(h.ctx.lastInput.arguments.provider,'p');assert.equal(h.ctx.lastInput.arguments.model,'m');assert.equal(h.ctx.lastInput.arguments.reasoning_effort,'high');
  assert.deepEqual(h.parent.options,{provider:'created',model:'stale'});
});

test('parent route changes do not rebind the selected pool target while authorization remains valid',async()=>{
  const h=makeHost({authorized:[{provider:'p',model:'m'},{provider:'q',model:'n'}]});
  h.ctx.beforePrepared=async()=>{await Promise.resolve();h.parent.model.current=()=>({provider:'q',model:'n',reasoningEffort:'low'});};
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const result=await h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec);
  assert.deepEqual(result.selected,{provider:'p',model:'m',effort:'low'});assert.equal(result.parentRouteUnchanged,false);
  assert.deepEqual(h.ctx.stages,['prepare','dispatch','complete']);
});

test('samples live authorization and never uses stale policy events', () => {
  const h=makeHost(),read=createAuthorizationReader(h.ctx);
  const routes=[{provider:'allowed',model:'exact'}];
  h.parent.session.events=[{type:'subagent/model-selection-policy',data:{allowedModels:routes}}];
  assert.deepEqual(read(h.parent),[{provider:'p',model:'m'}]);
  h.services.set('subagentModelSelection',{allowedRoutes:()=>routes});
  assert.deepEqual(read(h.parent),routes);assert.notEqual(read(h.parent)[0],routes[0]);
  for(const bad of [null,[],[...routes,...routes]]){
    h.services.set('subagentModelSelection',{allowedRoutes:()=>bad});
    assert.throws(()=>read(h.parent),{code:'AUTHORIZATION_INVALID'});
  }
});

test('absent native policy uses current selection, not stale request or creation defaults', () => {
  const { parent } = makeHost();
  assert.deepEqual(createAuthorizationReader({ get: () => undefined })(parent), [{ provider: 'p', model: 'm' }]);
  const state = [{ provider: 'allowed', model: 'allowed' }];
  const read = createAuthorizationReader({get:()=>({allowedRoutes:()=>state})});
  read(parent)[0].provider = 'mutated'; assert.equal(state[0].provider, 'allowed');
  assert.throws(() => createAuthorizationReader({ get:()=>({}) })(parent), { code: 'AUTHORIZATION_UNAVAILABLE' });
  parent.model.current=()=>undefined;
  assert.throws(()=>createAuthorizationReader({get:()=>undefined})(parent),{code:'AUTHORIZATION_UNAVAILABLE'});
});

test('status reports admission and authorization without using native defaults or running preflight',async()=>{
  const h=makeHost({extraModels:[target('other','low')]});
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const status=async()=> (await h.ctx.tools.get('router_status',h.parent).execute({},h.exec)).health;
  const settings={allowedRoutes:()=>undefined,defaultRoute:()=>assert.fail('native default must never grant access')};
  h.services.set('subagentModelSelection',settings);
  const healthy={service:'mounted',authorizedCount:1,blocked:[],preflighted:false};
  assert.deepEqual(await status(),healthy);
  const selected=await routeRequest(h);
  settings.allowedRoutes=()=>[{provider:'p',model:'other'}];
  assert.deepEqual(await status(),healthy);
  await assert.rejects(h.ctx.tools.get('routed_subagent',h.parent).execute(selected,h.exec),{code:'NO_ROUTE'});
  settings.allowedRoutes=()=>{throw Error('secret');};
  assert.deepEqual((await status()).blocked,['AUTHORIZATION_UNAVAILABLE']);
  settings.allowedRoutes=()=>undefined;
  service.runtime.ledger.pause(h.parent.id);
  assert.deepEqual((await status()).blocked,['RECOVERY_REQUIRED']);
  h.config.ui.enabled=false;
  assert.deepEqual((await status()).blocked,['ROUTER_DISABLED','RECOVERY_REQUIRED']);
  assert.equal(h.ctx.metadataLookups,0);assert.deepEqual(h.ctx.preflights,[]);assert.deepEqual(h.ctx.stages,[]);
});

test('native bridge preserves prepare dispatch complete, token scope, canonical value, deferred context and logs',async()=>{
  const h=makeHost(),calls=[],canonical={kind:'activation',name:''},context={content:'deferred'};let concluded=false;
  h.exec.deferContext=value=>calls.push(value);h.exec.concludeTurn=()=>{concluded=true;};
  const pipeline={
    async prepare(input){calls.push('prepare');assert.equal(input.agent,h.parent);assert.deepEqual(input.parent,{token:h.exec.token,host:h.exec.host});assert.equal(input.toolStep,h.exec.toolStep);canonical.name=input.arguments.name;return {kind:'dispatch',exec:{...input,definition:h.nativeDefinition}};},
    async dispatch(){calls.push('dispatch');h.ctx.catalog.push({id:'child',name:canonical.name});return {kind:'post-result'};},
    async complete(){calls.push('complete');return {isError:false,value:canonical,content:[{type:'text',text:'native rendered'}],additionalContexts:[context],concludesTurn:true};}
  };
  const logNested=async(exec,input,result)=>{assert.equal(exec,h.exec);assert.equal(result.value,canonical);h.events.push({type:'test/nested',data:{parentCallId:input.callId}});};
  const result=await createNativeInvoker(h.ctx,pipeline,logNested)(request,h.exec);
  assert.deepEqual(result,{kind:'activation',name:canonical.name,childId:'child'});
  assert.deepEqual(calls,['prepare','dispatch','complete',context]);assert.equal(concluded,true);
  assert.equal(h.events[0].type,'test/nested');assert.equal(h.events[0].data.parentCallId,h.exec.callId+':router');
});

test('native bridge cannot bypass missing admitted native tool or disabled model selection', async () => {
  const h = makeHost({ native: false });
  await assert.rejects(createNativeInvoker(h.ctx, {})(request, h.exec), { code: 'NATIVE_TOOL_UNAVAILABLE', definitelyNotStarted: true });
  h.nativeDefinition.parameters.properties={};h.ctx.tools.get=()=>h.nativeDefinition;
  await assert.rejects(createNativeInvoker(h.ctx, {})(request, h.exec), { code: 'NATIVE_MODEL_SELECTION_DISABLED', definitelyNotStarted: true });
  await assert.rejects(createNativeInvoker(h.ctx, {})(request, {}), { code: 'HOST_EXECUTION_REQUIRED' });
});

test('native bridge rejects missing and ambiguous identity output contracts before prepare', async () => {
  const invalid = [
    undefined,
    { type:'object',required:['kind','subagentId'],properties:{kind:{type:'string',const:'activation'},subagentId:{type:'string'}} },
    { type: 'object', required: ['kind'], properties: { kind: { type: 'string', const: 'activation' }, name: { type: 'string' } } },
    { type: 'object', required: ['kind'], properties: { kind: { type: 'string', const: 'activation' }, subagentId: { type: 'string' } } },
    { type: 'object', required: ['kind', 'subagentId'], properties: { kind: { type: 'string', const: 'activation' }, subagentId: { type: 'number' } } },
    { type: 'object', required: ['kind', 'subagentId'], properties: { kind: { type: 'string', enum: ['activation', 'queued'] }, subagentId: { type: 'string' } } }
  ];
  for (const schema of invalid) {
    const h = makeHost(); h.nativeDefinition.output.schema = schema;
    const service = new RouterService(h.ctx, h.config); await service[init]();
    await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h), h.exec),
      { code: 'NATIVE_OUTPUT_CONTRACT_UNSUPPORTED', definitelyNotStarted: true });
    assert.deepEqual(h.ctx.stages, []);
    assert.deepEqual(service.runtime.journal.load().map(row => row.status), ['intent', 'rejected']);
    assert.equal(service.runtime.ledger.state(h.parent.id).paused, false);
    assert.equal(service.runtime.ledger.state(h.parent.id).active.size, 0);
  }
});

test('native bridge rechecks output identity and tool definition after awaited preparation', async () => {
  for (const replace of [true, false]) {
    const h = makeHost();
    h.ctx.beforePrepared = async () => {
      await Promise.resolve();
      if (replace) h.ctx.tools.get = () => ({ ...h.nativeDefinition });
      else h.nativeDefinition.output.schema.required = ['kind'];
    };
    const service = new RouterService(h.ctx, h.config); await service[init]();
    await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h), h.exec),
      { code: replace ? 'NATIVE_TOOL_CHANGED' : 'NATIVE_OUTPUT_CONTRACT_UNSUPPORTED', definitelyNotStarted: true });
    assert.deepEqual(h.ctx.stages, ['prepare', 'complete']);
    assert.deepEqual(service.runtime.journal.load().map(row => row.status), ['intent', 'rejected']);
    assert.equal(service.runtime.ledger.state(h.parent.id).paused, false);
  }
});



test('native receipts bind the requested name to a verified Session id',async()=>{
  const h=makeHost();let closes=0;
  const observe=h.ctx.sessionQuery.observeSession.bind(h.ctx.sessionQuery);
  h.ctx.sessionQuery.observeSession=async(...args)=>{const source=await observe(...args);return {...source,[Symbol.dispose](){closes++;}};};
  h.ctx.subagents.resolveName=()=>assert.fail('name resolver permits id fallback and must not be used');
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const value=await h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec);
  assert.match(value.name,/^router-[a-f0-9]{24}$/);assert.equal(value.name,h.ctx.lastInput.arguments.name);
  assert.notEqual(value.name,'child');assert.equal(value.childId,'child');assert.equal(Object.hasOwn(value,'subagentId'),false);
  assert.equal(service.runtime.journal.load().find(row=>row.status==='accepted').childId,'child');
  assert.deepEqual(h.ctx.stages,['prepare','dispatch','complete']);assert.equal(closes,3);
});

test('native receipt rejects substituted, absent, malformed, duplicate and preexisting catalog identities without replay',async()=>{
  for(const scenario of ['other-name','missing-name','lead','path','missing-row','duplicate','old-id','old-name','bad-id','self','cross-parent','wrong-header-id','wrong-origin','missing-child','missing-post-catalog']){
    const h=makeHost();
    if(scenario==='old-id')h.ctx.catalog.push({id:'child',name:'existing'});
    const original=h.ctx.nativeBody;
    h.ctx.nativeBody=async args=>{
      if(scenario==='old-name'){
        // The host snapshot before dispatch is detached; changing an old row cannot
        // manufacture an unused child Session id.
        h.ctx.catalog.push({id:'old',name:args.name});h.sessions.set('old',{id:'old',header:{origin:'subagent',parentSession:h.parent.id}});
        return {kind:'activation',name:args.name};
      }
      const value=await original(args);
      if(scenario==='other-name')value.name='another-child';
      if(scenario==='missing-name')delete value.name;
      if(scenario==='lead')value.name='lead';
      if(scenario==='path')value.name='branch/child';
      if(scenario==='missing-row')h.ctx.catalog=[];
      if(scenario==='duplicate')h.ctx.catalog.push({id:'another-id',name:args.name});
      if(scenario==='bad-id')h.ctx.catalog[0].id=' ';
      if(scenario==='self')h.ctx.catalog[0].id=h.parent.id;
      if(scenario==='cross-parent')h.sessions.get('child').header.parentSession='foreign';
      if(scenario==='wrong-header-id')h.sessions.get('child').header.id='not-child';
      if(scenario==='wrong-origin')h.sessions.get('child').header.origin='user';
      if(scenario==='missing-child')h.sessions.delete('child');
      if(scenario==='missing-post-catalog')h.ctx.sessionQuery.observeSession=async()=>({header:{id:h.parent.id},projections:{values:{}},[Symbol.dispose](){}});
      // An injected subagentId must never override the catalog identity.
      value.subagentId='forged';return value;
    };
    if(scenario==='old-name'){
      const observe=h.ctx.sessionQuery.observeSession.bind(h.ctx.sessionQuery);
      let read=0;
      h.ctx.sessionQuery.observeSession=async(...args)=>{const source=await observe(...args);if(args[0]===h.parent.id&&read++===0)source.projections.values.subagentCatalog=[{id:'old',name:'old-name'}];return source;};
    }
    const service=new RouterService(h.ctx,h.config);await service[init]();
    const tool=h.definitions.get('routed_subagent').definition;
    await assert.rejects(tool.execute(await routeRequest(h),h.exec));
    assert.deepEqual(h.ctx.stages,['prepare','dispatch','complete'],scenario);
    const records=service.runtime.journal.load();assert.deepEqual(records.map(row=>row.status),['intent','unknown'],scenario);
    assert.equal(records.some(row=>row.childId==='forged'),false);assert.equal(service.runtime.ledger.state(h.parent.id).paused,true);
    await assert.rejects(tool.execute(await routeRequest(h),h.exec));assert.deepEqual(h.ctx.stages,['prepare','dispatch','complete']);
  }
});

test('forged subagentId in a native value is ignored in favor of catalog and owned Session evidence',async()=>{
  const h=makeHost(),native=h.ctx.nativeBody;h.ctx.nativeBody=async args=>({...await native(args),subagentId:'forged-id',childId:'forged-too'});
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const result=await h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec);
  assert.equal(result.childId,'child');assert.equal(Object.hasOwn(result,'subagentId'),false);
  assert.equal(service.runtime.journal.load().at(-1).childId,'child');
});

test('missing host identity observation, parent catalog and admitted name refuse before preparation',async()=>{
  for(const scenario of ['observer','catalog','parent-id','name-parameter']){
    const h=makeHost();
    if(scenario==='catalog')h.ctx.sessionQuery.observeSession=async()=>({header:{id:h.parent.id},[Symbol.dispose](){}});
    if(scenario==='parent-id')h.ctx.sessionQuery.observeSession=async()=>({header:{id:'foreign'},projections:{values:{subagentCatalog:[]}},[Symbol.dispose](){}});
    if(scenario==='name-parameter')delete h.nativeDefinition.parameters.properties.name;
    const service=new RouterService(h.ctx,h.config);await service[init]();
    if(scenario==='observer')delete h.ctx.sessionQuery; // Also fence disappearance after startup.
    await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec),{code:'NATIVE_IDENTITY_UNAVAILABLE',definitelyNotStarted:true});
    assert.deepEqual(h.ctx.stages,[]);assert.deepEqual(service.runtime.journal.load().map(row=>row.status),['intent','rejected']);
  }
});

test('native preparation cannot replace the generated child name and still completes denial',async()=>{
  const h=makeHost();h.ctx.beforePrepared=async input=>{input.arguments.name='replaced-name';};
  const service=new RouterService(h.ctx,h.config);await service[init]();
  await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec),{code:'NATIVE_TOOL_CHANGED',definitelyNotStarted:true});
  assert.deepEqual(h.ctx.stages,['prepare','complete']);assert.deepEqual(service.runtime.journal.load().map(row=>row.status),['intent','rejected']);
});

test('native preparation cannot replace the selected provider, model or effort',async()=>{
  for(const key of ['provider','model','reasoning_effort']){
    const h=makeHost();h.ctx.beforePrepared=async input=>{input.arguments[key]='substituted';};
    const service=new RouterService(h.ctx,h.config);await service[init]();
    await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec),{code:'NATIVE_ROUTE_CHANGED',definitelyNotStarted:true});
    assert.deepEqual(h.ctx.stages,['prepare','complete']);assert.equal(h.ctx.catalog.length,0);
    assert.equal(service.runtime.journal.load().at(-1).status,'rejected');assert.equal(service.runtime.ledger.state(h.parent.id).paused,false);
  }
});

test('parallel starts use distinct bound names and audit only their own real Session identities',async()=>{
  const h=makeHost();let number=0;h.config.ui.limits={maxActivePerModel:4};
  h.ctx.nativeBody=async args=>{const id='parallel-'+ ++number;h.ctx.catalog.push({id,name:args.name});h.sessions.set(id,{id,header:{origin:'subagent',parentSession:h.parent.id}});await Promise.resolve();return {kind:'activation',name:args.name};};
  const service=new RouterService(h.ctx,h.config);await service[init]();const tool=h.definitions.get('routed_subagent').definition;
  const args=await routeRequest(h);
  const values=await Promise.all([tool.execute(args,{...h.exec,callId:'one'}),tool.execute(args,{...h.exec,callId:'two'})]);
  assert.equal(new Set(values.map(value=>value.name)).size,2);assert.deepEqual(values.map(value=>value.childId).sort(),['parallel-1','parallel-2']);
  assert.deepEqual(service.runtime.journal.load().filter(row=>row.status==='accepted').map(row=>row.childId).sort(),['parallel-1','parallel-2']);
});

test('native bridge accepts a normalized single-value enum activation contract', async () => {
  const h = makeHost(); h.nativeDefinition.output.schema.properties.kind = { type: 'string', enum: ['activation'] };
  const service = new RouterService(h.ctx, h.config); await service[init]();
  assert.equal((await h.definitions.get('routed_subagent').definition.execute(await routeRequest(h), h.exec)).childId, 'child');
  assert.deepEqual(h.ctx.stages, ['prepare', 'dispatch', 'complete']);
});

test('guard denial still completes and proves no dispatch; post-dispatch errors stay uncertain', async () => {
  for (const dispatched of [false, true]) {
    const h = makeHost(); const stages = [];
    const result = { isError: true, error: { message: 'denied' }, content: [] };
    const pipeline = {
      async prepare(exec) { stages.push('prepare'); return { kind: dispatched ? 'dispatch' : 'post-result', exec:{...exec,definition:h.nativeDefinition}, result }; },
      async dispatch() { stages.push('dispatch'); return { kind: 'post-result', result }; },
      async complete(exec, outcome) { stages.push('complete'); return outcome.result; }
    };
    await assert.rejects(createNativeInvoker(h.ctx, pipeline)(request, h.exec), error => {
      assert.equal(error.definitelyNotStarted, dispatched ? undefined : true); return true;
    });
    assert.deepEqual(stages, dispatched ? ['prepare', 'dispatch', 'complete'] : ['prepare', 'complete']);
  }
});

test('disabled plugin hides delegation tools and opens no journal; status remains read-only', async () => {
  const h = makeHost();
  const disabled = new RouterService(h.ctx, {}); await disabled[init]();
  assert.equal(h.definitions.size, 7);
  assert.deepEqual(h.ctx.tools.getAll(h.parent).map(tool=>tool.name), ['delegation_config','router_status','router_reconcile']);
  assert.ok(h.ctx.tools.get('delegation_config',h.parent));
  assert.equal(h.ctx.tools.get('routed_subagent',h.parent),undefined);
  assert.ok(h.ctx.tools.get('router_status',h.parent));
  assert.equal(disabled.runtime,undefined);
  for(const dispose of h.effects)dispose();
  assert.throws(() => new RouterService(h.ctx, { ui: h.config.ui }), { code: 'AUDIT_PATH' });
  assert.throws(() => new RouterService(h.ctx, { ...h.config, auditFile: 'relative.jsonl' }), { code: 'AUDIT_PATH' });
});

test('invalid top-level configuration rejects before initialization',()=>{
  const h=makeHost();
  for(const config of [{policy:{enabled:false}}, {...h.config,auditFile:42}, {...h.config,unexpected:true}]){
    assert.throws(()=>new RouterService(h.ctx,config),{code:'INVALID_CONFIG'});
  }
  assert.deepEqual(h.ctx.stages,[]);
});

test('unsupported UI data stays untouched and offers diagnostics, not creation or automatic conversion',async()=>{
  for(const ui of [
    {schemaVersion:1,enabled:false}, {schemaVersion:0,enabled:false},
    {schemaVersion:3,enabled:false,candidates:[],teams:{enabled:false}},
    {schemaVersion:6,activeConfigId:'old',configs:[{id:'old',name:'Old',candidates:[]}]},
    {schemaVersion:7,enabled:true,activeConfigId:'old',configs:[{id:'old',name:'Old',defaultModel:poolLow}]},
    {...singlePool({enabled:true,targets:[poolLow]}),configs:[{id:'pool-1',name:'Old',defaultModel:poolLow}]},
    singlePool({enabled:true,targets:[poolLow],capabilities:[{...note,sources:[]}]})
  ]){
    const h=makeHost(),config={...h.config,ui},before=structuredClone(config);
    const service=new RouterService(h.ctx,config);await service[init]();
    assert.throws(()=>service.configuration(),{code:'INVALID_CONFIG'});
    const status=await h.ctx.tools.get('router_status',h.parent).execute({},h.exec);
    assert.equal(status.enabled,false);assert.equal(status.configurationError.code,'INVALID_CONFIG');
    assert.deepEqual(status.health.blocked,['INVALID_CONFIG']);assert.equal(service.runtime,undefined);
    for(const name of ['delegation_routes','routed_subagent','delegation_insights','delegation_feedback']){
      assert.equal(h.ctx.tools.get(name,h.parent),undefined);
    }
    assert.throws(()=>h.handlers.get('internal/config')(h.ctx.fiber,()=>config),{code:'INVALID_CONFIG'});
    assert.deepEqual(config,before);assert.deepEqual(h.ctx.stages,[]);
    await assert.rejects(access(h.config.auditFile),{code:'ENOENT'});
    await assert.rejects(access(h.config.auditFile+'.lock'),{code:'ENOENT'});
  }
});

test('unsupported UI allows explicit reconciliation of an existing accepted child without rewriting its attribution',async()=>{
  const h=makeHost(),config={...h.config,ui:{schemaVersion:7,enabled:true}};
  const before=structuredClone(config);
  const base={decisionId:'prior',parentId:h.parent.id,candidateId:'historical',kind:'subagent',...poolLow,roleId:'design',level:3};
  const prior=[{...base,status:'intent',time:1},{...base,status:'accepted',time:2,childId:'child'}];
  await writeFile(config.auditFile,prior.map(row=>JSON.stringify(row)+'\n').join(''));
  const service=new RouterService(h.ctx,config);await service[init]();
  assert.equal(service.runtime,undefined);
  await assert.rejects(access(config.auditFile+'.lock'),{code:'ENOENT'});
  h.sessions.clear();
  const events=[{seq:0,type:'turn/start',data:{turn:1}},{seq:1,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}}];
  h.ctx.sessionQuery.observeSession=async id=>({source:'prepared',header:{id,origin:'subagent',parentSession:h.parent.id},
    inheritedEventCount:0,persistedEventCount:events.length,events,[Symbol.dispose](){}});
  const result=await h.ctx.tools.get('router_reconcile',h.parent).execute({child_id:'child'},h.exec);
  assert.equal(result.settlement.reason,'completed');
  const records=service.runtime.journal.load();
  assert.deepEqual(records.slice(0,2),prior);assert.equal(records.length,3);
  assert.deepEqual([records[2].status,records[2].roleId,records[2].level],['settled','design',3]);
  assert.deepEqual(config,before);assert.deepEqual(h.ctx.stages,[]);
  assert.equal(h.ctx.tools.get('routed_subagent',h.parent),undefined);
});

test('plugin registration is root-only, preserves deep-frozen parent, and uses native canonical outcome', async () => {
  const h = makeHost(); const service = new RouterService(h.ctx, h.config); await service[init]();
  assert.equal(h.services.get('delegationRouter'), service);
  const admitted = ['delegation_config', 'router_status', 'router_reconcile', 'delegation_routes', 'routed_subagent', 'delegation_insights'];
  assert.deepEqual([...h.definitions.keys()], [...admitted, 'delegation_feedback']);
  assert.deepEqual(h.ctx.tools.getAll(h.parent).map(tool=>tool.name), admitted);
  const registration = h.definitions.get('routed_subagent');
  assert.equal(h.ctx.tools.get('routed_subagent',h.parent),registration.definition);
  const child = { id: 'child', session: { header: { parentSession: h.parent.id, origin: 'subagent' } } };
  assert.equal(h.ctx.tools.get('routed_subagent',child),undefined);
  const args = await routeRequest(h);
  assert.throws(() => registration.definition.execute(args, { ...h.exec, agent: child }), { code: 'HOST_EXECUTION_REQUIRED' });
  const before = JSON.stringify(h.parent.options);
  const value = await registration.definition.execute(args, h.exec);
  assert.equal(value.childId, 'child'); assert.equal(value.selected.effort, 'low');
  assert.equal(value.parentRouteUnchanged,true);
  assert.deepEqual(value.parentRouteBefore,{provider:'p',model:'m',effort:null});
  assert.deepEqual(value.parentRouteAfter,value.parentRouteBefore);
  assert.equal(JSON.stringify(h.parent.options), before);
  assert.deepEqual(h.ctx.stages, ['prepare', 'dispatch', 'complete']);
  assert.equal(h.ctx.lastInput.arguments.reasoning_effort, 'low');
  assert.deepEqual(registration.definition.output.render(args, value), [{ type: 'text', text: JSON.stringify(value) }]);
  assert.equal(h.ctx.projection,undefined);
  for (const dispose of h.effects) dispose();
});

test('structured UI configuration mounts the same guarded router and preserves parent options', async () => {
  const h=makeHost();
  const service=new RouterService(h.ctx,h.config);
  await service[init]();
  assert.equal(service.policy.enabled,true);
  assert.deepEqual(service.policy.pool.targets,[{...poolLow,enabled:true}]);
  const status=await h.definitions.get('router_status').definition.execute({},h.exec);
  assert.deepEqual(status.parentRoute,{provider:'p',model:'m',effort:null});
  assert.equal(Object.hasOwn(status,'teamRoutingAvailable'),false);
  assert.deepEqual(h.ctx.stages,[]);
  for(const dispose of h.effects)dispose();
});

test('post-save checks distinguish applied, restricted, pending, disabled and mismatched policy without model activity',async()=>{
  const h=makeHost();
  const service=new RouterService(h.ctx,h.config); await service[init]();
  const permission=createAuthorizationReader(h.ctx);
  const verify=ui=>service.verifyRouting(h.parent,ui,permission);
  const original=structuredClone(h.config.ui), prev=verify(original);
  assert.equal(prev.state,'active');assert.equal(prev.authorizedCount,1);assert.equal(prev.preflighted,false);
  assert.equal(prev.activeRevision,prev.expectedRevision);assert.equal(prev.activeRevision,prev.configuredRevision);
  h.config.ui={schemaVersion:8,enabled:true,activeConfigId:'new',configs:[{id:'new',name:'New',pool:{
    preference:'balanced', targets:[{provider:'p',model:'m',effort:'high'},{provider:'q',model:'n',effort:null}]}}]};
  service.manager.inFlight++;
  const waiting=verify(h.config.ui);
  assert.equal(waiting.state,'pending');assert.equal(waiting.activeRevision,prev.activeRevision);
  assert.notEqual(waiting.activeRevision,waiting.configuredRevision);
  service.manager.inFlight--;
  const restricted=verify(h.config.ui);
  assert.equal(restricted.state,'restricted');assert.equal(restricted.authorizedCount,1);
  assert.equal(restricted.activeRevision,waiting.configuredRevision);
  assert.equal(verify(original).state,'unverified');
  h.services.set('subagentModelSelection',{allowedRoutes:()=>[{provider:'p',model:'m'},{provider:'q',model:'n'}]});
  assert.equal(verify(h.config.ui).state,'active');
  service.runtime.ledger.pause(h.parent.id);assert.equal(verify(h.config.ui).state,'restricted');
  h.config.ui.enabled=false;
  const off=verify(h.config.ui);assert.equal(off.state,'disabled');assert.equal(off.activeRevision,restricted.activeRevision);
  assert.equal(h.ctx.tools.get('routed_subagent',h.parent),undefined);
  assert.equal(h.ctx.metadataLookups,0); assert.deepEqual(h.ctx.preflights,[]);assert.deepEqual(h.ctx.stages,[]);
  assert.deepEqual(service.runtime.journal.load(),[]);
});

test('only a committed reload starts a repaired volatile policy and reuses its journal',async()=>{
  const h=makeHost();h.ctx.fiber={};
  let ui={...h.config.ui,capabilities:[{...note,sources:[]}]};
  const service=new RouterService(h.ctx,{...h.config,ui:{__volatile:true,get:()=>ui}});await service[init]();
  const reload=h.handlers.get('app-boot/config-reload');
  const status=()=>h.ctx.tools.get('router_status',h.parent).execute({},h.exec);
  reload();assert.equal(service.runtime,undefined);
  h.handlers.get('internal/config')(h.ctx.fiber,()=>h.config);
  assert.equal(service.runtime,undefined);
  ui=h.config.ui;assert.deepEqual((await status()).health.blocked,['RUNTIME_NOT_READY']);
  await assert.rejects(access(h.config.auditFile+'.lock'),{code:'ENOENT'});
  reload();const active=await status();
  assert.ok(active.activeRevision);assert.equal(active.activeRevision,active.configuredRevision);
  assert.deepEqual(active.health.blocked,[]);
  const runtime=service.runtime;reload();assert.equal(service.runtime,runtime);
  ui={...ui,limits:{maxActivePerModel:1}};reload();
  assert.notEqual(service.runtime,runtime);assert.equal(service.runtime.journal,runtime.journal);
  assert.equal((await status()).configurationPending,false);
});

test('disabled or locked reload cannot claim a new journal or report readiness',async()=>{
  const h=makeHost(),warnings=[];h.ctx.logger.warn=text=>warnings.push(text);
  let ui={...h.config.ui,enabled:false};
  const service=new RouterService(h.ctx,{...h.config,ui:{__volatile:true,get:()=>ui}});await service[init]();
  const reload=h.handlers.get('app-boot/config-reload');
  reload();assert.equal(service.runtime,undefined);
  await writeFile(h.config.auditFile+'.lock','occupied',{flag:'wx'});
  ui=h.config.ui;reload();assert.equal(service.runtime,undefined);
  assert.match(warnings.at(-1),/RUNTIME_NOT_READY/);
  const status=await h.ctx.tools.get('router_status',h.parent).execute({},h.exec);
  assert.deepEqual(status.health.blocked,['RUNTIME_NOT_READY']);
  await access(h.config.auditFile+'.lock');assert.deepEqual(h.ctx.stages,[]);
});

test('volatile UI values remain editable while disabled and use pre-save validation before committing',async()=>{
 const h=makeHost();h.ctx.fiber={};
 let ui={...h.config.ui,enabled:false};
 const ref={__volatile:true,get:()=>ui};
 const service=new RouterService(h.ctx,{ui:ref,auditFile:h.config.auditFile});await service[init]();
 assert.equal(service.runtime,undefined);
 const edit=next=>{const value=h.handlers.get('internal/config')(h.ctx.fiber,()=>({ui:next,auditFile:h.config.auditFile}));ui=value.ui;};
 assert.throws(()=>edit({schemaVersion:3,enabled:true,candidates:[]}),{code:'INVALID_CONFIG'});
 assert.equal(ui.enabled,false);assert.equal(service.runtime,undefined);
 edit({...ui,enabled:true});
 assert.ok(h.ctx.tools.get('routed_subagent',h.parent));
 const result=await h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec);
 assert.equal(result.selected.model,'m');
  assert.throws(()=>edit({...ui,limits:{maxActivePerModel:1}}),{code:'CONFIG_BUSY'});
 assert.equal(ui.limits,undefined);
 edit({...ui,enabled:false});
 assert.equal(h.ctx.tools.get('routed_subagent',h.parent),undefined);
 await h.handlers.get('subagent/end')({id:'child',runId:'epoch',local:true});
  edit({...ui,enabled:true,limits:{maxActivePerModel:1}});
 assert.ok(h.ctx.tools.get('delegation_routes',h.parent));
 for(const dispose of h.effects)dispose();
});

test('default audit journal is profile-local and is not acquired merely by showing the UI',async()=>{
 const h=makeHost();h.services.set('profileContext',{dir:directory});
 const service=new RouterService(h.ctx,{});await service[init]();
 assert.equal(service.auditFile,path.join(directory,'delegation-router','audit.jsonl'));
 assert.equal(service.runtime,undefined);
 for(const dispose of h.effects)dispose();
});

test('router status reads owned live child request headers without fallback or cross-parent disclosure',async()=>{
 const h=makeHost();const service=new RouterService(h.ctx,h.config);await service[init]();
 const sessions=new Map([
  ['owned',{id:'owned',header:{origin:'subagent',parentSession:h.parent.id},requestHeader:()=>({config:{provider:'actual',model:'actual-model',reasoningEffort:'high',apiKey:'hidden'}})}],
  ['pending',{id:'pending',header:{origin:'subagent',parentSession:h.parent.id},requestHeader:()=>undefined}],
  ['other',{id:'other',header:{origin:'subagent',parentSession:'foreign'},requestHeader:()=>{throw Error('must not read')}}],
  ['wrong-id',{id:'different',header:{origin:'subagent',parentSession:h.parent.id},requestHeader:()=>{throw Error('must not read')}}]
 ]);
 h.services.set('sessions',{get:id=>sessions.get(id)});
 const status=args=>h.definitions.get('router_status').definition.execute(args,h.exec);
 assert.deepEqual((await status({child_id:'owned'})).observedChildRequestRoute,{provider:'actual',model:'actual-model',effort:'high'});
 assert.equal((await status({child_id:'pending'})).observedChildRequestRoute,null);
 for(const child_id of ['other','missing','wrong-id'])await assert.rejects(status({child_id}),{code:'CHILD_SCOPE'});
 assert.deepEqual(h.ctx.stages,[]);
 for(const dispose of h.effects)dispose();
});

test('discovery reads one current snapshot and returns detached authorized rows with zero preparation effects',async()=>{
  const h=makeHost({extraModels:[target('other','low','other')]});
  h.config.ui.enabled=false;const service=new RouterService(h.ctx,h.config);await service[init]();h.config.ui.enabled=true;
  h.ctx.llm.resolveModelInfo=()=>assert.fail('discovery must not resolve metadata');h.ctx.llm.resolveCallConfig=()=>assert.fail('discovery must not preflight');
  service.manager.createJournal=()=>assert.fail('discovery must not open a journal');service.manager.ensure=()=>assert.fail('discovery must not acquire a runtime');
  const configuration=service.configuration.bind(service);let reads=0;service.configuration=()=>{reads++;return configuration();};
  const registration=h.definitions.get('delegation_routes'),list=()=>registration.definition.execute({},h.exec);
  assert.deepEqual(registration.definition.parameters.properties,{});
  const value=await list();assert.equal(reads,1);assert.deepEqual(value.models,[poolLow]);
  assert.deepEqual(value.pool.targets,[{...poolLow,enabled:true}]);assert.match(value.eligibility,/No model has been preflighted/);
  assert.deepEqual(value.capabilities,[note]);
  for(const key of ['selected','candidateId','routingReason','evidenceStage','catalog','roles','defaultModel'])assert.equal(Object.hasOwn(value,key),false);
  assert.throws(()=>{value.models[0].model='changed';},TypeError);value.models.push({model:'fake'});
  assert.deepEqual((await list()).models,[poolLow]);
  assert.deepEqual(h.config.ui.configs[0].pool.targets,[poolLow,target('other','low','other')]);
  assert.equal(service.runtime,undefined);assert.equal(service.manager.journal,undefined);assert.equal(service.manager.inFlight,0);assert.equal(service.manager.calls.size,0);assert.equal(service.manager.pending(),false);
  assert.equal(h.ctx.metadataLookups,0);assert.deepEqual(h.ctx.preflights,[]);assert.deepEqual(h.ctx.stages,[]);
  await assert.rejects(access(h.config.auditFile+'.lock'),{code:'ENOENT'});
});

test('unavailable catalog and unsupported pool effort do not prevent listing but still refuse creation',async()=>{
  for(const unavailable of [false,true]){
    const h=makeHost();h.config.ui.configs[0].pool.targets=[target('m','unsupported')];
    const service=new RouterService(h.ctx,h.config);await service[init]();
    if(unavailable)h.ctx.llm.resolveModelInfo=async()=>undefined;
    const value=await h.definitions.get('delegation_routes').definition.execute({},h.exec);
    assert.equal(value.models[0].effort,'unsupported');assert.equal(h.ctx.metadataLookups,0);
    await assert.rejects(h.definitions.get('routed_subagent').definition.execute({...request,target:value.models[0],policy_revision:value.policy_revision},h.exec),{code:'NO_ROUTE'});
    assert.deepEqual(h.ctx.stages,[]);assert.deepEqual(h.ctx.preflights,[]);assert.deepEqual(service.runtime.journal.load(),[]);
  }
});

test('only exact authorized targets in the current pool can dispatch; prior selectors cannot bypass this',async()=>{
  const denied=target('m','low','denied');
  const h=makeHost({extraModels:[denied,poolHigh]});
  h.config.ui.configs.push({id:'other',name:'Other',pool:{preference:'balanced',targets:[poolLow]}});
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const list=()=>h.definitions.get('delegation_routes').definition.execute({},h.exec);
  const create=h.definitions.get('routed_subagent').definition;
  const call=(args,id)=>create.execute({...request,...args},{...h.exec,callId:id});
  h.config.ui.activeConfigId='other'; const stale=await list();
  h.config.ui.activeConfigId='pool-1'; const latest=await list();
  assert.notEqual(stale.policy_revision,latest.policy_revision);
  assert.deepEqual(stale.models,[poolLow]);assert.deepEqual(latest.models,[poolLow,poolHigh]);
  assert.doesNotMatch(JSON.stringify(latest),/denied/);
  const selection={target:poolHigh,policy_revision:latest.policy_revision};
  for(const args of [{},{target:poolHigh},{policy_revision:latest.policy_revision},
    {...selection,role_id:'design',level:3},{...selection,candidate_id:'primary'},{...selection,level:1}]){
    await assert.rejects(async()=>call(args,'invalid'),{code:'INVALID_REQUEST'});
  }
  await assert.rejects(call({...selection,policy_revision:stale.policy_revision},'stale'),{code:'STALE_POLICY'});
  await assert.rejects(call({...selection,target:denied},'denied'),{code:'NO_ROUTE'});
  assert.equal(h.ctx.metadataLookups,0);assert.deepEqual(h.ctx.stages,[]);assert.deepEqual(service.runtime.journal.load(),[]);
  const receipt=await call(selection,'ok');
  assert.match(receipt.candidateId,/^route:[a-f0-9]{64}$/);assert.deepEqual(receipt.selected,poolHigh);
  assert.equal(receipt.parentRouteUnchanged,true);assert.equal(h.ctx.metadataLookups,1);
  assert.equal(h.ctx.lastInput.arguments.reasoning_effort,'high');
  for(const field of ['target','role_id','level','candidate_id','policy_revision'])assert.ok(!Object.hasOwn(h.ctx.lastInput.arguments,field));
});

test('cold discovery revision is the creation revision and stale listing cannot create a child',async()=>{
  const h=makeHost();h.config.ui.enabled=false;const service=new RouterService(h.ctx,h.config);await service[init]();h.config.ui.enabled=true;
  const list=()=>h.definitions.get('delegation_routes').definition.execute({},h.exec);
  const first=await list();assert.equal(service.runtime,undefined);assert.equal(first.policy_revision,service.manager.status().configuredRevision);
  h.config.ui.capabilities[0].description='Updated';const latest=await list();assert.notEqual(latest.policy_revision,first.policy_revision);assert.equal(service.runtime,undefined);
  await assert.rejects(h.definitions.get('routed_subagent').definition.execute({...request,target:poolLow,policy_revision:first.policy_revision},h.exec),{code:'STALE_POLICY'});
  assert.equal(service.runtime.revision,latest.policy_revision);assert.equal(h.ctx.metadataLookups,0);assert.deepEqual(h.ctx.stages,[]);
  const result=await h.definitions.get('routed_subagent').definition.execute({...request,target:poolLow,policy_revision:latest.policy_revision},{...h.exec,callId:'fresh'});
  assert.equal(result.selected.model,'m');assert.equal(h.ctx.metadataLookups,1);assert.equal(h.ctx.preflights.length,1);
});

test('subagent/end event bridges exact parent and child identity before native receipt', async () => {
  const h = makeHost(); const service = new RouterService(h.ctx, h.config); await service[init]();
  const observe = h.ctx.sessionQuery.observeSession.bind(h.ctx.sessionQuery);
  h.ctx.sessionQuery.observeSession = async (id, options) => id === 'early-child' && !h.sessions.has(id) ? {source:'prepared',header:{id,origin:'subagent',parentSession:h.parent.id},[Symbol.dispose](){}} : observe(id,options);
  h.ctx.nativeBody = async args => {
    h.ctx.catalog.push({id:'early-child',name:args.name});
    h.sessions.set('early-child',{id:'early-child',header:{id:'early-child',origin:'subagent',parentSession:h.parent.id}});
    h.handlers.get('subagent/start')({id:'early-child',runId:'early',local:true});
    h.sessions.delete('early-child');
    await h.handlers.get('subagent/end')({id:'early-child',runId:'early',local:true});
    return {kind:'activation',name:args.name};
  };
  const value = await h.definitions.get('routed_subagent').definition.execute(await routeRequest(h), h.exec);
  assert.equal(value.childId, 'early-child');
  assert.deepEqual(service.runtime.journal.load().map(record => record.status), ['intent', 'accepted', 'settled']);
});

test('default native logging does not append private events or prompts into host Session', async () => {
  const h = makeHost(); const service = new RouterService(h.ctx, h.config); await service[init]();
  await h.definitions.get('routed_subagent').definition.execute(await routeRequest(h), h.exec);
  assert.deepEqual(h.events, []);
});

test('incompatible core host leaves no tools, RPCs, or audit effects', async () => {
  for (const capability of ['sessionQuery', 'sessionProjections', 'tools', 'llm']) {
    const h = makeHost();
    h.services.set('typert', { register() { assert.fail('Do not mount RPCs on an inactive core'); } });
    delete h.ctx[capability];
    const before = structuredClone(h.config);
    const service = new RouterService(h.ctx, h.config);
    await assert.rejects(service[init](), { code: 'HOST_INCOMPATIBLE' });
    assert.equal(h.definitions.size, 0);
    assert.equal(h.handlers.size, 0);
    assert.deepEqual(h.config, before);
    await assert.rejects(access(h.config.auditFile + '.lock'), { code: 'ENOENT' });
    assert.equal(service.runtime, undefined);
  }
});

test('incompatible settings registry warns without disabling routing', async () => {
  const h = makeHost();
  h.ctx.logger.warn = message => h.events.push(message);
  h.services.set('typert', {});
  const service = new RouterService(h.ctx, h.config);
  await service[init]();
  assert.match(h.events[0], /SETTINGS_RPC_UNAVAILABLE/);
  assert.equal(service.draftService, undefined);
  assert.equal((await h.definitions.get('routed_subagent').definition.execute(await routeRequest(h), h.exec)).childId, 'child');
});

test('runtime recovery failure closes journal ownership before initialization rejects', async () => {
  const h = makeHost();
  await writeFile(h.config.auditFile, JSON.stringify({ status: 'invalid' }) + '\n');
  const service = new RouterService(h.ctx, h.config);
  await assert.rejects(service[init](), { code: 'AUDIT_CORRUPT' });
  await assert.rejects(access(h.config.auditFile + '.lock'), { code: 'ENOENT' });
});

test('lifecycle settlement errors pause parent routing and never escape host event emitter', async () => {
  const h = makeHost(); const service = new RouterService(h.ctx, h.config); await service[init]();
  service.runtime.settle = () => { throw new Error('audit disk failure'); };
  await assert.doesNotReject(h.handlers.get('subagent/end')({ id: 'child',runId:'e',local:true }));
  assert.equal(service.runtime.ledger.state(h.parent.id).paused, true);
  assert.equal(h.events[0].type, 'logger/error');
  h.ctx.logger.error = () => { throw Error('logger failure'); };
  await assert.doesNotReject(h.handlers.get('subagent/end')({ id: 'child',runId:'e',local:true }));
});

test('status cards distinguish acceptance, observed request, and end even after disabling routing',async()=>{
  const h=makeHost();const service=new RouterService(h.ctx,h.config);await service[init]();
  const status=args=>h.definitions.get('router_status').definition.execute(args??{},h.exec);
  assert.deepEqual((await status()).decisions,[]);
  await h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec);
  let card=(await status({limit:1})).decisions[0];assert.equal(card.status,'accepted');assert.equal(card.accepted,true);assert.equal(card.observed,null);assert.equal(card.settled,false);
  h.sessions.get('child').requestHeader=()=>({config:{provider:'p',model:'m',reasoningEffort:'low',apiKey:'DO_NOT_EXPOSE'}});
  card=(await status()).decisions[0];assert.equal(card.status,'observed');assert.deepEqual(card.observed,{provider:'p',model:'m',effort:'low'});
  h.config.ui.enabled=false;await h.handlers.get('subagent/end')({id:'child',runId:'epoch',local:true});await h.handlers.get('subagent/end')({id:'child',runId:'epoch',local:true});
  card=(await status()).decisions[0];assert.equal(card.status,'settled');assert.equal(card.settled,true);
  const records=service.runtime.journal.load();assert.equal(records.filter(row=>row.status==='settled').length,1);
  assert.doesNotMatch(JSON.stringify(await status()),/DO_NOT_EXPOSE|Independent useful work|Do useful work/);
  for(const limit of [0,101,1.2,'1'])await assert.rejects(status({limit}),{code:'INVALID_REQUEST'});
});

test('registered recovery tool verifies root and residency after observation before one redacted failure append',async()=>{
  const h=makeHost(),base={decisionId:'prior',parentId:h.parent.id,candidateId:'legacy',kind:'subagent',provider:'p',model:'m',effort:'low'};
  const initial=[{...base,status:'intent',time:1},{...base,status:'accepted',time:2,childId:'child'}];
  await writeFile(h.config.auditFile,initial.map(r=>JSON.stringify(r)+'\n').join(''));
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const tool=h.ctx.tools.get('router_reconcile',h.parent),args={child_id:'child',expected_error_code:'TRANSPORT'};
  assert.equal(tool.parameters.properties.expected_error_code.type,'string');
  const status=()=>h.ctx.tools.get('router_status',h.parent).execute({},h.exec);
  let observations=0,afterRead=()=>{};
  const events=[{seq:0,type:'turn/start',data:{turn:1}},{seq:1,type:'turn/end',data:{turn:1,reason:{kind:'error',error:{code:'TRANSPORT',message:'SECRET_MESSAGE'}}}}];
  h.ctx.sessionQuery.observeSession=async id=>{
    observations++;assert.equal(id,'child');afterRead();
    return {source:'prepared',header:{id,origin:'subagent',parentSession:h.parent.id},inheritedEventCount:0,persistedEventCount:events.length,events,[Symbol.dispose](){}};
  };
  for(const invalid of [null,{},Object.create(args),{...args,force:true},{child_id:'child',get expected_error_code(){throw Error('getter');}},
    ...[undefined,null,false,{},'','invalid code','A'.repeat(65)].map(expected_error_code=>({...args,expected_error_code}))]){
    await assert.rejects(tool.execute(invalid,h.exec),{code:'INVALID_REQUEST'});
  }
  assert.equal(observations,0);
  const registry=h.services.get('sessions'),lookup=h.ctx.agents.get;
  h.sessions.clear();
  await assert.rejects(tool.execute({child_id:'child'},h.exec),{code:'CHILD_NOT_SETTLED'});
  await assert.rejects(tool.execute({...args,expected_error_code:'OTHER'},h.exec),{code:'CHILD_NOT_SETTLED'});
  for(const race of ['session','agent','no-registry','parent','abort']){
    const controller=new AbortController();
    afterRead=()=>{
      if(race==='session')h.sessions.set('child',{});
      if(race==='agent')h.ctx.agents.get=id=>id==='child'?{}:lookup(id);
      if(race==='no-registry')h.services.delete('sessions');
      if(race==='parent')h.ctx.agents.get=()=>({...h.parent});
      if(race==='abort')controller.abort();
    };
    await assert.rejects(tool.execute(args,{...h.exec,signal:controller.signal}),race==='abort'?{name:'AbortError'}:{code:race==='parent'?'HOST_EXECUTION_REQUIRED':'CHILD_NOT_SETTLED'});
    h.ctx.agents.get=lookup;h.sessions.clear();h.services.set('sessions',registry);
  }
  afterRead=()=>{};
  assert.deepEqual(service.runtime.journal.load(),initial);assert.deepEqual((await status()).health.blocked,['RECOVERY_REQUIRED']);
  const result=await tool.execute(args,h.exec),state=await status(),rows=service.runtime.journal.load();
  assert.deepEqual(result.settlement,{source:'persisted-turn-end',startSeq:0,endSeq:1,reason:'error',errorCode:'TRANSPORT'});
  assert.equal(rows.length,3);assert.deepEqual(rows[2].settlement,result.settlement);
  assert.deepEqual(state.health.blocked,[]);assert.equal(state.switchingBlocked,false);assert.equal(state.routedSubagentAvailable,true);
  assert.equal(state.decisions[0].terminalReason,'error');assert.equal(state.decisions[0].errorCode,'TRANSPORT');
  assert.doesNotMatch(JSON.stringify([state,result,rows]),/SECRET_MESSAGE/);assert.deepEqual(h.ctx.stages,[]);
});

test('discovery rejects unexpected arguments, nonlive roots and cancellation without preparing a route',async()=>{
  const h=makeHost(),service=new RouterService(h.ctx,h.config);await service[init]();
  const definition=h.definitions.get('delegation_routes').definition;
  let invoked=0;const getter=Object.defineProperty({},'prompt',{enumerable:true,get(){invoked++;return 'unsafe';}});
  for(const args of [{candidate_id:'primary'},{prompt:'task'},{description:'task'},{selection_reason:'old'},{policy_revision:'old'},{lane:'review'},getter,[],null,Object.create({}),{[Symbol('s')]:1}])await assert.rejects(definition.execute(args,h.exec),{code:'INVALID_REQUEST'});
  assert.equal(invoked,0);
  await assert.rejects(definition.execute({},{...h.exec,agent:{...h.parent}}),{code:'HOST_EXECUTION_REQUIRED'});
  for(const header of [{origin:'subagent'},{origin:'interactive',parentSession:'ancestor'}]){
    const root={...h.parent,session:{...h.parent.session,header}};h.ctx.agents.get=()=>root;
    await assert.rejects(definition.execute({},{...h.exec,agent:root}),{code:'ROOT_ONLY'});
  }
  h.ctx.agents.get=()=>h.parent;
  const abort=new AbortController();abort.abort();await assert.rejects(definition.execute({},{...h.exec,signal:abort.signal}),{code:'CANCELLED'});
  assert.equal(h.ctx.metadataLookups,0);assert.deepEqual(h.ctx.preflights,[]);assert.deepEqual(h.ctx.stages,[]);assert.deepEqual(service.runtime.journal.load(),[]);
});

test('discovery rechecks cancellation and live root identity after synchronous authorization reads',async()=>{
  for(const action of ['cancel','replace']){
    const h=makeHost(),controller=new AbortController();h.exec.signal=controller.signal;
    h.services.set('subagentModelSelection',{allowedRoutes:()=>{if(action==='cancel')controller.abort();else h.ctx.agents.get=()=>undefined;}});
    const service=new RouterService(h.ctx,h.config);await service[init]();
    await assert.rejects(h.definitions.get('delegation_routes').definition.execute({},h.exec),{code:action==='cancel'?'CANCELLED':'HOST_EXECUTION_REQUIRED'});
    assert.equal(h.ctx.metadataLookups,0);assert.deepEqual(h.ctx.preflights,[]);assert.deepEqual(h.ctx.stages,[]);
  }
});

test('discovery filters unauthorized targets and their notes and fails closed without authority',async()=>{
  const h=makeHost({authorized:[{provider:'q',model:'n'}],extraModels:[target('n','low','q')]});
  const visible={provider:'q',model:'n',description:'Visible'};h.config.ui.capabilities.push(visible);
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const value=await h.definitions.get('delegation_routes').definition.execute({},h.exec);
  assert.deepEqual(value.models,[target('n','low','q')]);assert.equal(h.ctx.metadataLookups,0);
  assert.deepEqual(value.capabilities,[visible]);assert.doesNotMatch(JSON.stringify(value),/Fast route/);
  const missing=makeHost();missing.services.set('subagentModelSelection',{});
  const other=new RouterService(missing.ctx,missing.config);await other[init]();
  await assert.rejects(missing.definitions.get('delegation_routes').definition.execute({},missing.exec),{code:'AUTHORIZATION_UNAVAILABLE'});
});

test('plugin mounts optional bounded root guidance without acquiring runtime on disabled configuration',async()=>{
  const h=makeHost(),sections=[];let removed=0;
  h.services.set('systemPrompt',{section:value=>{sections.push(value);return ()=>removed++;}});
  h.config.ui.enabled=false;
  const service=new RouterService(h.ctx,h.config);await service[init]();
  const step={agent:h.parent,toolStep:h.exec.toolStep};
  assert.equal(sections.length,1);assert.equal(sections[0].text(step),'');assert.equal(service.runtime,undefined);
  const status=await h.definitions.get('router_status').definition.execute({},h.exec);assert.deepEqual(status.decisions,[]);assert.equal(service.manager.journal,undefined);
  h.config.ui.enabled=true;assert.match(sections[0].text(step),/prefer routed_subagent.*policy_revision/s);assert.equal(service.runtime,undefined);
  assert.equal(sections[0].text({...step,agent:{...h.parent}}),'');h.config.ui.enabled=false;assert.equal(sections[0].text(step),'');
  for(const dispose of h.effects)dispose();assert.equal(removed,1);
});

test('native prepare await rechecks authorization before dispatch and records rejected not unknown',async()=>{
 const h=makeHost();const service=new RouterService(h.ctx,h.config);await service[init]();
 const original=service.runtime.readAuthorization;let revoked=false;service.runtime.readAuthorization=parent=>revoked?[]:original(parent);
 h.ctx.beforePrepared=async()=>{await Promise.resolve();revoked=true;};
 await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec),error=>error.definitelyNotStarted===true);
 assert.deepEqual(h.ctx.stages,['prepare','complete']);assert.deepEqual(service.runtime.journal.load().map(row=>row.status),['intent','rejected']);assert.equal(service.runtime.ledger.state(h.parent.id).paused,false);
});

test('disable or cancellation while native prepare awaits cannot dispatch and still completes',async()=>{
  for(const action of ['disable','cancel']){
    const h=makeHost();const service=new RouterService(h.ctx,h.config);await service[init]();
    const controller=new AbortController();h.exec.signal=controller.signal;
    h.ctx.beforePrepared=async()=>{await Promise.resolve();if(action==='disable')h.config.ui.enabled=false;else controller.abort();};
    await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec),error=>error.definitelyNotStarted===true);
    assert.deepEqual(h.ctx.stages,['prepare','complete']);assert.deepEqual(service.runtime.journal.load().map(row=>row.status),['intent','rejected']);
  }
});

test('fence rejection preserves primary cause and rejected audit despite cleanup or postprocessing failures',async()=>{
  for(const stage of ['complete','defer','conclude','log']){
    const h=makeHost();const service=new RouterService(h.ctx,h.config);await service[init]();
    h.ctx.beforePrepared=async()=>{await Promise.resolve();h.config.ui.enabled=false;};
    const fail=()=>{throw Error(stage+' failed');};
    if(stage==='complete')h.ctx.completeHook=fail;
    if(stage==='defer'){h.ctx.mapResult=result=>({...result,additionalContexts:[{}]});h.exec.deferContext=fail;}
    if(stage==='conclude'){h.ctx.mapResult=result=>({...result,concludesTurn:true});h.exec.concludeTurn=fail;}
    if(stage==='log'){
      const {ToolExecutionPipeline}=await import('@deepseek-ai/dsh-tools/pipeline');
      service.runtime.invokeNative=createNativeInvoker(h.ctx,new ToolExecutionPipeline(h.ctx,nativeSource(h.ctx.tools)),fail);
    }
    await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec),error=>{
      assert.equal(error.code,'STALE_CONFIG');assert.equal(error.definitelyNotStarted,true);
      assert.equal(stage==='complete'?error.completionFailed:error.postProcessingFailed,true);return true;
    });
    assert.deepEqual(h.ctx.stages,['prepare','complete']);assert.deepEqual(service.runtime.journal.load().map(row=>row.status),['intent','rejected']);assert.equal(service.runtime.ledger.state(h.parent.id).paused,false);
  }
});

test('ordinary guard denial plus postprocessing error still proves no dispatch',async()=>{
  const h=makeHost();const service=new RouterService(h.ctx,h.config);await service[init]();h.ctx.denied=true;
  h.ctx.mapResult=result=>({...result,additionalContexts:[{}]});h.exec.deferContext=()=>{throw Error('context failed');};
  await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h),h.exec),error=>error.definitelyNotStarted===true);
  assert.deepEqual(h.ctx.stages,['prepare','complete']);assert.deepEqual(service.runtime.journal.load().map(row=>row.status),['intent','rejected']);
});

test('bridge rejects asynchronous admission hook instead of silently dispatching',async()=>{
  const h=makeHost(),steps=[];
  const pipeline={async prepare(input){steps.push('prepare');return {kind:'dispatch',exec:{...input,definition:h.nativeDefinition}};},async dispatch(){steps.push('dispatch');throw Error('must not dispatch');},async complete(_exec,outcome){steps.push('complete');return outcome.result;}};
  await assert.rejects(createNativeInvoker(h.ctx,pipeline)(request,h.exec,async()=>{throw Error('late denial');}),{code:'INVALID_ADMISSION_HOOK',definitelyNotStarted:true});
  assert.deepEqual(steps,['prepare','complete']);
});

test('a null-effort target cannot silently inherit parent effort on the same native route',async()=>{
 for(const when of ['initial','after-prepare']){
  const h=makeHost();h.config.ui.configs[0].pool.targets=[target('m')];
  h.ctx.llm.resolveModelInfo=async()=>({inputModalities:['text'],contextWindow:200000});
  const inherited=()=>({provider:'p',model:'m',reasoningEffort:'high'});
  if(when==='initial')h.parent.model.current=inherited;
  else h.ctx.beforePrepared=async()=>{h.parent.model.current=inherited;};
  const service=new RouterService(h.ctx,h.config);await service[init]();
  await assert.rejects(h.definitions.get('routed_subagent').definition.execute(await routeRequest(h,target('m')),h.exec),{code:'NULL_EFFORT_INHERITANCE'});
  assert.equal(h.ctx.stages.includes('dispatch'),false);
  assert.deepEqual(service.runtime.journal.load().map(row=>row.status),when==='initial'?[]:['intent','rejected']);
 }
});

async function poolHost(experience = true) {
  const h = makeHost(), dir = path.join(directory, 'profile-' + sequence);
  const state = {cwd:dir, remote:undefined, auth:[{provider:'p',model:'m'}], revision:1, reads:0, approvals:0};
  const pool = {experience, preference:'economy',targets:[
    {...poolLow,billing:'api',pricing:{currency:'USD',input:1,output:2}},poolHigh,
    {...poolLow,model:'off',enabled:false,note:'Excluded'}, {...poolLow,provider:'other',note:'Forbidden'}
  ]};
  h.config.ui = {schemaVersion:8,enabled:true,activeConfigId:'pool',configs:[{id:'pool',name:'Work',pool},
    {id:'other',name:'Other',pool:{preference:'balanced',targets:[poolHigh]}}],capabilities:[{provider:'p',model:'m',description:'Local note',generated:'Metadata',basis:'Evidence'}]};
  h.ctx.fiber={entry:{options:{id:'router'}}};
  h.services.set('workingDirectory',{get:()=>state.cwd,host:()=>state.remote});
  h.services.set('profileContext',{dir});
  h.services.set('approval',{request(){state.approvals++;assert.fail('No per-creation approval');}});
  h.services.set('subagentModelSelection',{allowedRoutes:()=>state.auth});
  h.services.set('settings',{describe:()=>[{ns:'router',applies:'live',revision:state.revision,value:{ui:h.config.ui}}]});
  const service = new RouterService(h.ctx,h.config);await service[init]();
  service.catalogRequests = new Set();
  service.catalogRemoteError = class extends Error { constructor(code,message,data) {super(message);this.code=code;this.data=data;} };
  const owner = async args => {
    h.ctx.invocation={peer:{principal:{kind:'owner'}}};
    try {return await service.poolData({activeConfigId:'pool',revision:state.revision,...args});}
    finally {h.ctx.invocation=undefined;}
  };
  const tool = (name, args={}, exec=h.exec) => h.definitions.get(name).definition.execute(args, exec);
  const start = async () => {
    const {policy_revision} = await tool('delegation_routes');
    return tool('routed_subagent',{...request,target:poolLow,policy_revision});
  };
  const end = async () => {
    await h.handlers.get('subagent/end')({id:'child',runId:'epoch',local:true});
    const events = [
      ['turn/start',{turn:1}], ['step/start',{turn:1,step:0}],
      ['request/header',{reason:'initial',header:{config:{provider:'p',model:'m',reasoningEffort:'low'}}}],
      ['assistant/message',{turn:1,step:0,message:{source:{kind:'model',provider:'p',model:'m'}},usage:{inputTokens:20,outputTokens:10}}],
      ['step/end',{turn:1,step:0}], ['turn/end',{turn:1,reason:{kind:'completed'}}]
    ].map(([type,data],seq)=>({type,data,seq}));
    const previous = h.ctx.sessionQuery.observeSession;
    h.ctx.sessionQuery.observeSession = async id => {
      if (id !== 'child') return previous(id);
      state.reads++; await state.duringRead?.();
      return {source:'prepared',header:{id,origin:'subagent',parentSession:'parent'},inheritedEventCount:0,
        persistedEventCount:events.length,events,[Symbol.dispose](){}};
    };
    return events;
  };
  return {...h, service, state, pool, dir, tool, start, end, owner};
}

test('committed preference reload during native preparation updates discovery but keeps original audit and feedback', async () => {
  const h = await poolHost(), {service, tool, ctx, handlers} = h;
  const original = await tool('delegation_routes'), runtime = service.runtime;
  const change = preference => {
    const next = structuredClone(h.config);
    next.ui.configs[0].pool.preference = preference;
    const before = runtime.revision;
    handlers.get('internal/config')(ctx.fiber, () => next);
    assert.equal(runtime.revision, before);
    h.config.ui = next.ui;
    handlers.get('app-boot/config-reload')();
    assert.equal(service.runtime, runtime);
    assert.notEqual(runtime.revision, before);
  };
  ctx.beforePrepared = () => change('quality');
  const receipt = await h.start();
  assert.deepEqual(receipt.selected, poolLow);
  assert.deepEqual(ctx.stages, ['prepare','dispatch','complete']);
  change('custom');
  const latest = await tool('delegation_routes'), status = await tool('router_status');
  assert.equal(latest.pool.preference, 'custom');
  assert.equal((await tool('delegation_insights')).preference, 'custom');
  assert.notEqual(latest.policy_revision, original.policy_revision);
  assert.equal(status.activeRevision, latest.policy_revision);
  assert.equal(status.configurationPending, false);
  assert.deepEqual(status.health.blocked, []);
  assert.equal(service.verifyRouting(h.parent,h.config.ui,() => h.state.auth).state, 'restricted'); // An unauthorized target remains excluded.
  await h.end();
  const rows = runtime.journal.load();
  assert.deepEqual(rows.map(row => row.status), ['intent','accepted','settled']);
  assert.ok(rows.every(row => row.policyRevision === original.policy_revision));
  const args = {decision_id:receipt.decisionId, outcome:'first_pass', tags:['review']};
  // The stored preference may change again during usage verification, before reload.
  h.state.duringRead = () => { h.config.ui.configs[0].pool.preference = 'balanced'; };
  const feedback = await tool('delegation_feedback', args);
  h.state.duringRead = undefined;
  handlers.get('app-boot/config-reload')();
  assert.equal(feedback.record.effort, 'low');
  const [card] = (await tool('router_status')).decisions;
  assert.equal(card.policyRevision, original.policy_revision);
  assert.equal(card.assessment.outcome, 'first_pass');
  h.config.ui.configs[0].pool.targets[0].pricing.input++;
  handlers.get('app-boot/config-reload')();
  await assert.rejects(tool('delegation_feedback', args), {code:'FEEDBACK_UNVERIFIED'});
  assert.equal((await tool('router_status')).decisions[0].assessment, undefined);
});

test('preference updates never bypass revocation at native dispatch', async () => {
  const h = await poolHost();
  h.ctx.beforePrepared = () => {
    h.pool.preference = 'quality';
    h.handlers.get('app-boot/config-reload')();
    h.state.auth = [poolHigh];
  };
  await assert.rejects(h.start(), {code:'STALE_AUTHORIZATION', definitelyNotStarted:true});
  assert.deepEqual(h.ctx.stages, ['prepare','complete']);
  assert.deepEqual(h.service.runtime.journal.load().map(r => r.status), ['intent','rejected']);
});

test('pool admission changes live, never requests creation approval, and never exposes owner suggestions to the Agent', async () => {
  const h=await poolHost(false), {ctx,tool,parent,service}=h;
  const admitted = () => ctx.tools.getAll(parent).map(row=>row.name).filter(name=>['delegation_insights','delegation_feedback'].includes(name));
  assert.deepEqual(admitted(),['delegation_insights']);
  const args={decision_id:'other',outcome:'first_pass',tags:['review']};
  await assert.rejects(tool('delegation_feedback',args),{code:'POOL_UNAVAILABLE'});
  h.pool.experience=true;
  assert.deepEqual(admitted(),['delegation_insights','delegation_feedback']);
  const listing=await tool('delegation_routes'), insight=await tool('delegation_insights',{tags:['review']});
  assert.deepEqual(listing.models,[poolLow,poolHigh]);assert.deepEqual(insight.targets,listing.pool.targets);
  assert.deepEqual(insight.cases,[]);assert.equal(insight.experienceUnavailable,undefined);
  assert.deepEqual(insight.capabilities[0],h.config.ui.capabilities[0]);
  assert.doesNotMatch(JSON.stringify([listing,insight]),/suggestions|Excluded|Forbidden/);
  assert.equal(Object.hasOwn((await tool('router_status')).health,'defaultAuthorized'),false);
  await assert.rejects(tool('delegation_insights',{target:{...poolLow,model:'off'}}),{code:'NO_ROUTE'});
  await assert.rejects(tool('delegation_insights',{project:'another'}),{code:'INVALID_REQUEST'});
  await assert.rejects(tool('delegation_insights',{}, {...h.exec,toolStep:{agent:parent,declares:()=>false}}),{code:'POOL_UNAVAILABLE'});
  ctx.invocation={peer:{principal:{kind:'guest'}}};
  await assert.rejects(tool('delegation_insights'),{code:'POOL_OWNER_REQUIRED'});ctx.invocation=undefined;
  assert.ok((await h.owner({action:'summary'})).suggestions.length);
  assert.equal(h.ctx.metadataLookups,0);assert.equal(service.runtime.journal.load().length,0);
  await assert.rejects(access(service.poolTools.file),{code:'ENOENT'});
  h.config.ui.activeConfigId='other';assert.deepEqual(admitted(),['delegation_insights']);
  assert.deepEqual((await tool('delegation_insights')).targets,[{...poolHigh,enabled:true}]);
  await assert.rejects(tool('delegation_feedback',args),{code:'POOL_UNAVAILABLE'});
  h.config.ui.activeConfigId='pool';h.config.ui.enabled=false;assert.deepEqual(admitted(),[]);
  await assert.rejects(tool('delegation_insights'),{code:'POOL_UNAVAILABLE'});
  assert.equal(h.state.approvals,0);
});

test('an effort-limited grant is never widened in discovery, creation or feedback', async () => {
  const h=await poolHost();
  h.state.auth=[poolHigh];
  assert.deepEqual((await h.tool('delegation_routes')).models,[poolHigh]);
  await assert.rejects(h.start(),{code:'NO_ROUTE'});
  assert.equal(h.ctx.metadataLookups,0);
  h.state.auth=[{provider:'p',model:'m',efforts:['low']}];
  assert.deepEqual((await h.tool('delegation_routes')).models,[poolLow]);
  await assert.rejects(h.start(),{code:'NO_ROUTE'}); // Same call ID still has the original rejection.
  h.exec.callId='new-authorized-choice';
  const receipt=await h.start(); await h.end();
  h.state.duringRead=()=>{ h.state.auth=[poolHigh]; };
  await assert.rejects(h.tool('delegation_feedback',{decision_id:receipt.decisionId,outcome:'partial',tags:['review']}),{code:'FEEDBACK_UNVERIFIED'});
  await assert.rejects(access(h.service.poolTools.file),{code:'ENOENT'});
  const invalid={provider:'p',model:'m',get efforts() { assert.fail('must not invoke adapter getter'); }};
  h.state.auth=[invalid];
  await assert.rejects(h.tool('delegation_routes'),{code:'AUTHORIZATION_INVALID'});
});

test('clearing retained records during verification takes precedence over in-flight feedback', async () => {
  const h=await poolHost(), {tool,owner,service}=h;
  const receipt=await h.start();await h.end();
  const audit=service.runtime.journal.load();
  service.poolTools.store().record({project:h.dir,parentId:'other-parent',decisionId:'prior',childId:'old-child',
    target:poolLow,outcome:'partial',tags:['review'],retentionDays:90});
  const records=(await owner({action:'summary'})).records;
  assert.equal(records.length,1);assert.match(records[0].projectRef,/^[0-9a-f]{12}$/);
  h.state.duringRead=async()=>{ await owner({action:'clear'}); };
  await assert.rejects(tool('delegation_feedback',{decision_id:receipt.decisionId,outcome:'partial',tags:['review']}),{code:'FEEDBACK_UNVERIFIED'});
  assert.deepEqual((await owner({action:'summary'})).records,[]);
  assert.deepEqual(service.runtime.journal.load(),audit);
});

test('pool feedback follows settled audit and actual usage, owner correction and removal do not rewrite audit or resurrect via replay', async () => {
  const h=await poolHost(), {tool,owner,service}=h;
  const receipt=await h.start(), args={decision_id:receipt.decisionId,outcome:'first_pass',tags:['review'],lesson:'Checked edge cases.'};
  await assert.rejects(tool('delegation_feedback',args),{code:'FEEDBACK_UNVERIFIED'});
  await h.end(); const original=service.runtime.journal.load();
  assert.deepEqual(original.map(row=>row.status),['intent','accepted','settled']);
  assert.equal((await tool('router_status')).decisions[0].assessment,undefined);
  const result=await tool('delegation_feedback',args);
  assert.equal(result.record.outcome,'first_pass');assert.deepEqual(result.record.estimatedCost,{currency:'USD',amount:0.00004});
  assert.equal(Object.hasOwn(result.record,'projectRef'),false);
  assert.deepEqual(await tool('delegation_feedback',args),result);
  await assert.rejects(tool('delegation_feedback',{...args,outcome:'partial'}),{code:'EXPERIENCE_CONFLICT'});
  assert.deepEqual((await tool('delegation_insights',{tags:['REVIEW']})).cases,[result.record]);
  assert.deepEqual((await tool('delegation_insights')).cases,[]);
  assert.deepEqual((await tool('delegation_insights',{target:poolHigh,tags:args.tags})).cases,[]);
  h.state.cwd=path.join(h.dir,'other');
  assert.deepEqual((await tool('delegation_insights',{tags:args.tags})).cases,[]);
  assert.equal((await tool('router_status')).decisions[0].assessment,undefined);
  assert.equal((await h.start()).decisionId,receipt.decisionId);
  await assert.rejects(tool('delegation_feedback',args),{code:'FEEDBACK_UNVERIFIED'});
  h.state.cwd=h.dir;
  const status=await tool('router_status');
  assert.equal(status.decisions[0].assessment.outcome,'first_pass');
  assert.doesNotMatch(JSON.stringify(status),/Checked edge cases|review|suggestions/);
  const id=result.record.id;
  const corrected=await owner({action:'correct',id,outcome:'partial'});
  assert.ok(corrected.records[0].correctedByOwner);
  assert.equal((await tool('router_status')).decisions[0].assessment.source,'owner');
  await assert.rejects(tool('delegation_feedback',args),{code:'FEEDBACK_UNVERIFIED'});
  await owner({action:'disable',id});
  assert.deepEqual((await tool('delegation_insights',{tags:args.tags})).cases,[]);
  assert.equal((await tool('router_status')).decisions[0].assessment,undefined);
  assert.deepEqual((await owner({action:'remove',id})).records,[]);
  await assert.rejects(tool('delegation_feedback',args),{code:'FEEDBACK_UNVERIFIED'});
  assert.deepEqual((await owner({action:'summary'})).records,[]);
  assert.deepEqual(service.runtime.journal.load(),original);assert.equal(h.state.approvals,0);
});

test('feedback rejects forged, mismatched, remote and revoked evidence, including changes during observation', async () => {
  const h=await poolHost(), {tool,service,state}=h;
  const receipt=await h.start(), events=await h.end();
  const args={decision_id:receipt.decisionId,outcome:'partial',tags:['analysis']};
  for (const override of [{decision_id:'wrong'}, {provider:'p'}, {usage:{inputTokens:999}}, {outcome:'environment',lesson:'No.'}]) {
    await assert.rejects(tool('delegation_feedback',{...args,...override}));
  }
  assert.equal(state.reads,0);
  state.remote={id:'remote',cwd:state.cwd};
  assert.equal((await tool('delegation_insights',{tags:args.tags})).experienceUnavailable,true);
  await assert.rejects(tool('delegation_feedback',args),{code:'FEEDBACK_UNVERIFIED'});state.remote=undefined;
  events[2].data.header.config.reasoningEffort='high';
  await assert.rejects(tool('delegation_feedback',args),{code:'FEEDBACK_UNVERIFIED'});
  events[2].data.header.config.reasoningEffort='low';
  state.duringRead=()=>{ state.auth=[{provider:'q',model:'n'}]; };
  await assert.rejects(tool('delegation_feedback',args),{code:'FEEDBACK_UNVERIFIED'});
  state.auth=undefined;state.duringRead=()=>{ h.pool.experience=false; };
  await assert.rejects(tool('delegation_feedback',args),{code:'POOL_UNAVAILABLE'});
  await assert.rejects(access(service.poolTools.file),{code:'ENOENT'});
  assert.deepEqual(service.runtime.journal.load().map(row=>row.status),['intent','accepted','settled']);
});

test('corrupt local experience cannot block a routed creation or appear as a successful read', async () => {
  const h=await poolHost(), {service,tool}=h;
  await mkdir(path.dirname(service.poolTools.file),{recursive:true});
  await writeFile(service.poolTools.file,'{"secret":"DO_NOT_EXPOSE"}',{mode:0o600});
  const insights=await tool('delegation_insights',{tags:['review']});
  assert.equal(insights.experienceUnavailable,true);assert.doesNotMatch(JSON.stringify(insights),/DO_NOT_EXPOSE/);
  assert.equal((await h.owner({action:'summary'})).experienceUnavailable,true);
  const receipt=await h.start();await h.end();
  await assert.rejects(tool('delegation_feedback',{decision_id:receipt.decisionId,outcome:'unknown',tags:[]}),{code:'EXPERIENCE_UNAVAILABLE'});
  assert.equal(service.runtime.journal.load().at(-1).status,'settled');
});
