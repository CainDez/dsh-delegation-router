/** Actual shipped Typert registry/Gateway/client; isolated fake LLM, never a live profile.
 * Run with matching Desktop Electron in ELECTRON_RUN_AS_NODE=1 mode, followed by host package.json.
 * Proves owner catalog and pool RPCs work and retired draft RPCs are not registered.
 */
import assert from 'node:assert/strict';
import {createRequire, registerHooks, syncBuiltinESMExports} from 'node:module';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import childProcess from 'node:child_process';

if (process.argv.length !== 3) throw Error('Pass exactly one matching DSH runtime package.json; ASAR hosts require Electron Node mode.');
const hostRequire = createRequire(resolve(process.argv[2]));
const counts = {networkAttempts:0, processAttempts:0, metadata:0, fakePreparations:0, fakeStreams:0, accessDecisions:0, businessCalls:0};
const restores = [];
function block(object, key, counter) {
  const original = object[key];
  object[key] = () => { counts[counter]++; throw Error('Forbidden detached preflight side effect: ' + key); };
  restores.push(() => { object[key] = original; });
}
block(globalThis, 'fetch', 'networkAttempts');
for (const mod of [http, https]) for (const key of ['request','get']) block(mod,key,'networkAttempts');
for (const key of ['connect','createConnection']) block(net,key,'networkAttempts');
block(net.Socket.prototype,'connect','networkAttempts'); block(tls,'connect','networkAttempts');
block(dgram.Socket.prototype,'send','networkAttempts');
for (const key of ['exec','execSync','execFile','execFileSync','spawn','spawnSync','fork']) block(childProcess,key,'processAttempts');
syncBuiltinESMExports();
const source = new URL('../src/',import.meta.url).href;
const hook = registerHooks({resolve(specifier,context,next) {
  if (context.parentURL?.startsWith(source) && (specifier.startsWith('@deepseek-ai/') || specifier === 'zod')) {
    return next(pathToFileURL(hostRequire.resolve(specifier)).href,context);
  }
  return next(specifier,context);
}});
const hostImport = name => import(pathToFileURL(hostRequire.resolve(name)).href);
let host, client, unmount;
try {
  const {Context} = await hostImport('@deepseek-ai/cordis');
  const {TypertRegistry} = await hostImport('@deepseek-ai/dsh-typert-registry');
  const {TypertGatewayService} = await hostImport('@deepseek-ai/dsh-api-gateway');
  const {apply:applyClient} = await hostImport('@deepseek-ai/dsh-api-gateway/client');
  const {catalogDescriptors,mountCatalogRemote} = await import('../src/catalog-remote.js');
  const {SubagentRouterService} = await import('../src/router-service.js');
  const {SettingsReviews, reviewProjection} = await import('../src/settings-review.js');
  const {SessionConfig} = await import('../src/session-config.js');
  const {z} = await hostImport('zod');

  const provider = {id:'detached-worker',name:'Detached worker'};
  const efforts = [{id:'low',name:'Low'},{id:'high',name:'High'}];
  const expectedCatalog = {groups:[{...provider,models:[{id:'worker',name:'Worker',inputModalities:['text'],contextWindow:65536,reasoning:{efforts}}]}],failures:[],
    health:{service:'mounted',configuration:'valid',enabled:false,authorization:'allowlist',allowedRoutes:[{provider:provider.id,model:'worker'}],nativeDefault:{provider:'native',model:'independent'}}};
  let failListProviders = false;
  const fakeLlm = {
    listProviders() {
      if (failListProviders) throw Error('private-adapter-detail https://vendor.invalid/?api_key=DO_NOT_EXPOSE');
      return [provider];
    },
    listModels(id) { assert.equal(id,provider.id); return [{id:'worker',name:'Worker'}]; },
    async resolveModelInfo(p,m,signal) {
      counts.metadata++; assert.equal(signal.aborted,false);
      return {provider:p,id:m,model:m,inputModalities:['text'],context:{contextWindow:65536},reasoning:{efforts}};
    },
    async prepareCall() { counts.fakePreparations++; throw Error('The catalog must never prepare inference'); },
    stream() { counts.fakeStreams++; throw Error('The catalog must never stream'); },
  };

  host = new Context();
  host.provide('llm',fakeLlm);
  host.provide('subagentModelSelection',{
    allowedRoutes:()=>[{provider:provider.id,model:'worker'}],defaultRoute:()=>({provider:'native',model:'independent'})
  });
  let allowNonOwner = false;
  host.provide('remoteAccess',{decide() { counts.accessDecisions++; return allowNonOwner ? {kind:'allow'} : {kind:'deny',reason:'no-grant'}; }});
  new TypertRegistry(host);
  let capturedRpc;
  const rpcReady = new Promise(resolveReady => {
    host.provide('connection',{rpc:{intercept(channel,matches,handler) {
      assert.equal(channel,'/api'); capturedRpc = {matches,handler}; resolveReady(); return () => {};
    }}});
  });
  // Direct RPCs rebind this.ctx to the gateway. Give the two Cordis fibers
  // different Loader entries; never stub the production settingsNamespace().
  let gateway;
  await host.plugin({name:'detachedGateway', apply(ctx) {
    ctx.fiber.entry = {options:{id:'typert-gateway'}};
    gateway = new TypertGatewayService(ctx,{});
  }});
  const target = {provider:provider.id,model:'worker',effort:'low'};
  const ui = {schemaVersion:8,activeConfigId:'current',configs:[{id:'current',name:'Current',pool:{preference:'balanced',targets:[target]}}],capabilities:[]};
  const request = {action:'summary',activeConfigId:ui.activeConfigId,revision:4};
  const form = {ns:'delegation-router',revision:4,applies:'live',value:{ui},user:{ui}};
  const forms = [{ns:'typert-gateway',revision:4,applies:'live',value:{}},form];
  host.provide('settings',{describe:()=>forms});
  const root = { id:'detached-review' };
  host.provide('agents',{get:id=>id === root.id ? root : undefined});
  const reviews = new SettingsReviews();
  let receiver, storeReads = 0;
  const records = [];
  class DetachedCatalogReceiver extends SubagentRouterService {
    manager = {status:()=>({enabled:false})};
    poolTools = {store(readOnly) {
      storeReads++; assert.equal(readOnly,true);
      return {ownerRecords(scope) { assert.deepEqual(scope.targets,[target]); return records; }};
    }};
    settingsReviews = reviews;
    assertRoot(agent) { assert.equal(agent,root); }
    reviewSettings(...args) { counts.businessCalls++; return super.reviewSettings(...args); }
    poolData(...args) { counts.businessCalls++; return super.poolData(...args); }
    modelCatalog(...args) { counts.businessCalls++; return super.modelCatalog(...args); }
  }
  await host.plugin({name:'detachedRouter', async apply(ctx) {
    ctx.fiber.entry = {options:{id:'delegation-router'}};
    receiver = new DetachedCatalogReceiver(ctx,{ui});
    await mountCatalogRemote(receiver);
  }});
  assert.notEqual(receiver.ctx.fiber,gateway.ctx.fiber);
  assert.equal(receiver.settingsNamespace(),form.ns);
  await rpcReady;
  const signal = new AbortController().signal;
  const owner = {principal:{kind:'owner'},signal}, guest = {principal:{kind:'detached-guest'},signal};
  const rpc = (method,args,peer=owner,callSignal=signal) => capturedRpc.handler('delegationRouter/'+method,{args},callSignal,peer);

  // The retired draft RPCs must not exist on the service or in the host registry.
  assert.equal(typeof receiver.generateDraft,'undefined');
  assert.equal(typeof receiver.validateDraft,'undefined');
  assert.equal(host.typert.local.list().length,3);
  const registered = method => { try { return host.typert.local.get('delegationRouter/'+method); } catch { return undefined; } };
  assert.equal(registered('generateDraft'),undefined);
  assert.equal(registered('validateDraft'),undefined);
  assert.equal(capturedRpc.matches('delegationRouter/generateDraft'),false);
  assert.equal(capturedRpc.matches('delegationRouter/validateDraft'),false);
  let legacyAnswer;
  try { legacyAnswer = await gateway.invoke({namespace:'delegationRouter',method:'generateDraft',args:{request:{}},signal,peer:owner}); }
  catch { legacyAnswer = undefined; }
  assert.equal(legacyAnswer,undefined,'retired draft RPC must not answer');
  let legacyEnvelope;
  try { legacyEnvelope = await capturedRpc.handler('delegationRouter/generateDraft',{args:{request:{}}},signal,owner); }
  catch { legacyEnvelope = undefined; }
  assert.notEqual(legacyEnvelope?.ok,true,'retired draft RPC must not answer over the wire');
  assert.deepEqual({businessCalls:counts.businessCalls,metadata:counts.metadata},{businessCalls:0,metadata:0});

  const [descriptor] = catalogDescriptors();
  assert.deepEqual(catalogDescriptors().map(value=>value.method),['modelCatalog','poolData','reviewSettings']);
  assert.equal(host.typert.local.get('delegationRouter/modelCatalog').service,'delegationRouter');
  assert.deepEqual(descriptor.invocation,{kind:'direct'});
  assert.deepEqual(descriptor.parameters,[]);
  assert.equal(descriptor.cancellation.parameter,'signal');
  assert.equal(descriptor.result.mode,'strict');
  assert.equal(descriptor.result.typeSymbol,'dsh-delegation-router#ModelCatalog');
  assert.equal(descriptor.result.create().parse(expectedCatalog).groups.length,1);
  assert.throws(()=>descriptor.result.create().parse({groups:[]}));

  const direct = await gateway.invoke({namespace:'delegationRouter',method:'modelCatalog',args:{},signal,peer:owner});
  assert.deepEqual(direct,expectedCatalog);
  assert.equal(counts.accessDecisions,0,'the owner connection is never evaluated against the non-owner policy');
  const ownerEnvelope = await rpc('modelCatalog',{});
  assert.equal(ownerEnvelope.ok,true);
  assert.deepEqual(ownerEnvelope.value,expectedCatalog);

  const metadataBeforeDenials = counts.metadata;
  const denied = await rpc('modelCatalog',{},guest);
  assert.equal(denied.ok,false); assert.equal(denied.error.code,'remote-access/denied');
  allowNonOwner = true;
  const ownerOnly = await rpc('modelCatalog',{},guest);
  assert.equal(ownerOnly.ok,false); assert.equal(ownerOnly.error.code,'gateway/forbidden');
  const poolOwnerOnly = await rpc('poolData',{request},guest);
  assert.equal(poolOwnerOnly.ok,false); assert.equal(poolOwnerOnly.error.code,'gateway/forbidden');
  const draftGuest = await rpc('poolData',{request:{...request,action:'draft',targets:[target],generator:target}},guest);
  assert.equal(draftGuest.ok,false); assert.equal(draftGuest.error.code,'gateway/forbidden');
  assert.equal(storeReads,0);
  allowNonOwner = false;
  assert.equal(counts.metadata,metadataBeforeDenials,'denied principals never reach the adapter');
  assert.equal(counts.fakePreparations,0,'the catalog never prepares inference');

  let factory;
  runInNewContext(await readFile(new URL('../client.js',import.meta.url),'utf8'),{
    window:{__ModuleLoader__:{load(definition) { assert.equal(definition.id,'dsh-delegation-router'); factory=definition.factory; }}}
  },{filename:'detached-catalog-client',timeout:1000,codeGeneration:{strings:false,wasm:false}});
  const browser = factory(name => { assert.equal(name,'react'); return {}; });
  client = new Context(); new TypertRegistry(client);
  const transportCalls = [];
  client.provide('connection',{interactions:'answer',registerGenerationSource:()=>()=>{},start:()=>({stop(){}}),rpc:{
    async call(channel,endpoint,payload,callSignal) {
      assert.equal(channel,'/api'); transportCalls.push({endpoint,keys:Object.keys(payload.args)});
      return JSON.parse(JSON.stringify(await capturedRpc.handler(endpoint,JSON.parse(JSON.stringify(payload)),callSignal,owner)));
    },
    open() { throw Error('Streaming transport is not used by the unary catalog'); },
  },generation:{getSnapshot:()=>undefined},isLoopback:true});
  applyClient(client);
  unmount = await client.remote.$mount({package:'dsh-delegation-router',descriptors:browser.catalogRemoteDescriptors()});
  const catalogResult = await client.remote.delegationRouter.modelCatalog(signal);
  assert.equal(catalogResult.ok,true);
  assert.deepEqual(catalogResult.value,expectedCatalog);
  assert.equal(transportCalls[0].endpoint,'delegationRouter/modelCatalog');
  assert.equal(transportCalls[0].keys.includes('request'),false,'the catalog RPC takes no request payload');
  const poolResult = await client.remote.delegationRouter.poolData(request,signal);
  const draft = await client.remote.delegationRouter.poolData({...request,action:'draft',targets:[target]},signal);
  assert.deepEqual([poolResult.ok,draft.ok],[true,true],JSON.stringify({history:poolResult.error,draft:draft.error}));
  assert.equal(poolResult.ok,true,JSON.stringify(poolResult));
  assert.deepEqual(poolResult.value,{records:[],suggestions:[{kind:'missing',...target},{kind:'cost',...target}]});
  assert.deepEqual(transportCalls.at(-1),{endpoint:'delegationRouter/poolData',keys:['request']});
  const stale = await client.remote.delegationRouter.poolData({...request,revision:3,action:'clear'},signal);
  assert.equal(stale.ok,false);assert.equal(stale.error.details.code,'POOL_STALE');
  const wrongPool = await client.remote.delegationRouter.poolData({...request,activeConfigId:'other'},signal);
  assert.equal(wrongPool.ok,false);assert.equal(wrongPool.error.details.code,'POOL_STALE');
  forms.pop(); // The gateway settings remain available, but the router entry is missing.
  const missingEntry = await client.remote.delegationRouter.poolData(request,signal);
  assert.equal(missingEntry.ok,false);assert.equal(missingEntry.error.details.code,'POOL_SETTINGS_UNAVAILABLE');
  forms.push(form);
  assert.equal(storeReads,1);
  assert.equal(draft.ok,true,JSON.stringify(draft));assert.match(draft.value.drafts[0].generated,/65536/);
  assert.deepEqual(ui.capabilities,[]);

  // Drive the native client state through the mounted client and real Host RPC.
  // No React substitute, live profile, model connection or settings writer.
  const snapshot = {...form, status:'ready', writable:true};
  const editor = new browser.RouterEditor({
    configForms:{get(ns) { assert.equal(ns,form.ns); return {getSnapshot:()=>snapshot,subscribe:()=>()=>{}}; }, describe:()=>({})},
    get(name) { assert.equal(name,'remote:delegationRouter'); return client.remote.delegationRouter; }
  }, key=>browser.dictionaries.en[key]);
  const view = new browser.RouterView();
  const pageRequest = async input => {
    const count = transportCalls.length;
    view.go(input.action === 'draft' ? 'pool-drafts' : 'pool-history', {poolAction:{
      token:editor.viewToken(),draft:editor.getSnapshot().draft,activeConfigId:ui.activeConfigId
    }});
    await view.requestPool(editor,input);
    assert.equal(transportCalls.length,count+1,'one RPC per action without stale retries');
    const action = view.getSnapshot().poolAction;
    assert.equal(action.error,undefined); assert.equal(action.completed,input.action);
    return action.result;
  };
  const record = {...target,id:'local-1',time:1700000000000,outcome:'first_pass',disabled:false,tags:['offline']};
  records.push(record);
  const history = await pageRequest({action:'summary'});
  assert.equal(history.records[0].id,record.id); assert.equal(history.suggestions.length,2);
  assert.equal(history.experienceUnavailable,false); assert.equal(storeReads,2);
  const draftInput = {action:'draft',targets:[target],language:'en'};
  const metadata = await pageRequest(draftInput);
  assert.match(metadata.drafts[0].generated,/65536/); assert.equal(counts.fakePreparations,0);
  // Enable a deterministic generator for exactly one explicit, authorized request.
  const originalPrepare = fakeLlm.prepareCall;
  let prepared = 0, streamed = 0;
  fakeLlm.prepareCall = async (config,abort,configure) => {
    prepared++; assert.equal(abort.aborted,false); assert.equal(config.reasoningEffort,target.effort);
    configure({}, {provider:provider.id,id:target.model,reasoning:{efforts}});
    return {config, async *stream() {
      streamed++; yield {type:'block-end',index:0,block:{type:'text',text:'[["m1","extract"]]'}};
      yield {type:'finish',reason:{kind:'stop'}};
    }};
  };
  try {
    const assisted = await pageRequest({...draftInput,generator:target});
    assert.match(assisted.drafts[0].generated,/AI hypothesis.*extracting structured fields/);
    assert.equal(prepared,1); assert.equal(streamed,1);
    assert.equal(editor.getSnapshot().dirty,false); assert.deepEqual(ui.capabilities,[]);
  } finally { fakeLlm.prepareCall = originalPrepare; editor.dispose(); }

  // Detached owner Settings document, exercised over the shipped gateway in
  // both directions. No native approval answerer or live profile is connected.
  let saved = structuredClone(ui), revision = 0;
  const settings = {describe:()=>[{ns:'detached',revision,applies:'live',value:{ui:saved},schema:{dict:{ui:{}}}}],
    async mutate(ns,ops,base){ assert.equal(ns,'detached');assert.equal(base,revision);saved=ops[0].value;revision++; }};
  const tool = new SessionConfig({ reviews,llm:fakeLlm,assertCaller:({agent})=>assert.equal(agent,root),
    getNamespace:()=> 'detached',getSettings:()=>settings,readLiveUi:()=>saved,readAuthorization:()=>[target] });
  const exec = {agent:root,token:Symbol(),callId:'read-and-confirm',signal};
  const preview = await tool.execute({action:'preview',create_pool:{id:'copy',name:'Copy',source_ids:['current']},
    routing_enabled:true,activate_preset_id:'copy'},exec);
  const review = {action:'review',preview_id:preview.previewId};
  const projection = reviewProjection(z);
  const start = projection.init({},3);
  const event = {type:'tool/call',seq:3,data:{callId:exec.callId,name:'delegation_config',arguments:JSON.stringify(review)}};
  assert.equal(projection.apply(start,{...event,seq:2}),start);
  assert.equal(projection.apply(start,{...event,data:{...event.data,arguments:'{'}}),start);
  const projected=projection.stateSchema.parse(projection.apply(start,event));
  const address=projection.wire.viewSchema.parse(projection.wire.view(projected));
  assert.deepEqual(address,{callId:exec.callId,previewId:preview.previewId});
  const waiting=tool.execute(review,exec);
  try {
    const peek={...address,sessionId:root.id,action:'peek'};
    allowNonOwner=true;
    const forbidden=await rpc('reviewSettings',{request:peek},guest);
    assert.equal(forbidden.ok,false);assert.equal(forbidden.error.code,'gateway/forbidden');
    const form=await client.remote.delegationRouter.reviewSettings(peek,signal);
    assert.equal(form.ok,true,JSON.stringify(form));assert.deepEqual(form.value.preview,preview);assert.equal(revision,0);
    const submit={...peek,action:'save',formKey:form.value.formKey};
    assert.equal((await rpc('reviewSettings',{request:submit},guest)).error.code,'gateway/forbidden');
    assert.equal(revision,0);allowNonOwner=false;
    const done=await client.remote.delegationRouter.reviewSettings(submit);
    assert.equal(done.ok,true,JSON.stringify(done));assert.equal(done.value.state,'saved',JSON.stringify(done));
    assert.deepEqual(await waiting,done.value);assert.equal(revision,1);assert.equal(saved.activeConfigId,'copy');
    assert.deepEqual(saved.configs[0],ui.configs[0]);
    assert.deepEqual(saved.configs[1],{id:'copy',name:'Copy',pool:{preference:'balanced',experience:false,retentionDays:90,targets:[{...target,enabled:true}]}});
    assert.deepEqual(preview.changes.createPool.sourceIds,['current']);
    assert.equal('migration' in preview || 'migration' in done.value,false);
    assert.equal((await client.remote.delegationRouter.reviewSettings(submit)).value.state,'unavailable');assert.equal(revision,1);
    const ended=projection.apply(projected,{type:'tool/result',seq:4,data:{message:{toolCallId:exec.callId}}});
    assert.equal(projection.wire.view(ended),null);
  } finally {tool.close();}

  failListProviders = true;
  const failure = await client.remote.delegationRouter.modelCatalog(signal);
  failListProviders = false;
  assert.equal(failure.ok,false); assert.equal(failure.error.code,'delegation-router/catalog');
  assert.equal(failure.error.details.code,'CATALOG_FAILED');
  assert.equal(JSON.stringify(failure).includes('DO_NOT_EXPOSE'),false);
  assert.equal(JSON.stringify(failure).includes('private-adapter-detail'),false);

  const metadataBeforeCancel = counts.metadata;
  const aborted = new AbortController(); aborted.abort();
  const cancelled = await client.remote.delegationRouter.modelCatalog(aborted.signal);
  assert.equal(cancelled.ok,false);
  assert.equal(counts.metadata,metadataBeforeCancel,'a pre-aborted catalog call performs no adapter work');

  const oldMethod = client.remote.delegationRouter.modelCatalog;
  const metadataAtUnmount = counts.metadata;
  await unmount(); unmount = undefined;
  const retired = await oldMethod(signal);
  assert.equal(retired.ok,false);
  assert.equal(counts.metadata,metadataAtUnmount);

  assert.equal(counts.fakePreparations,0); assert.equal(counts.fakeStreams,0);
  assert.equal(counts.networkAttempts,0); assert.equal(counts.processAttempts,0);
  console.log(JSON.stringify({
    hostVersion: JSON.parse(await readFile(resolve(process.argv[2]),'utf8')).version,
    actualHostRegistry:true,actualHostGateway:true,actualHostClientMount:true,
    separateGatewayAndRouterFibers:true,clientHistoryWithRecords:true,clientMetadataDraft:true,
    offlineAiDraftPreparations:prepared,offlineAiDraftStreams:streamed,missingRouterEntryRejected:true,
    actualHostCatalogRpc:true,actualHostPoolRpc:true,actualOwnerReviewRpc:true,reviewReplayDenied:true,ownerDraftWithoutInference:true,retiredDraftRpcUnregistered:true,catalogOwnerGuard:true,
    ownerRpcEnvelope:true,nonOwnerPolicyRejected:true,nonOwnerBusinessGuardRejected:true,
    sanitizedFailureEnvelope:true,clientCancellation:true,cancellationCode:cancelled.error.code,mountDisposal:true,
    catalogNeverRunsInference:true,liveProfile:false,credentialsRead:false,settingsWrites:0,agentsCreated:0,paidCalls:0,...counts},null,2));
} finally {
  await unmount?.(); await client?.fiber.dispose(); await host?.fiber.dispose();
  hook.deregister(); for (const restore of restores.reverse()) restore(); syncBuiltinESMExports();
}
