/** Actual shipped Typert registry/Gateway/client; isolated fake LLM, never a live profile.
 * Run with matching Desktop Electron in ELECTRON_RUN_AS_NODE=1 mode, followed by host package.json.
 * Proves the read-only modelCatalog RPC works and that the retired draft RPCs are not registered.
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
  if (context.parentURL?.startsWith(source) && specifier.startsWith('@deepseek-ai/')) {
    return next(pathToFileURL(hostRequire.resolve(specifier)).href,context);
  }
  return next(specifier,context);
}});
const hostImport = name => import(pathToFileURL(hostRequire.resolve(name)).href);
let host, client, unmount;
try {
  const {Context,Service} = await hostImport('@deepseek-ai/cordis');
  const {TypertRegistry} = await hostImport('@deepseek-ai/dsh-typert-registry');
  const {TypertGatewayService} = await hostImport('@deepseek-ai/dsh-api-gateway');
  const {apply:applyClient} = await hostImport('@deepseek-ai/dsh-api-gateway/client');
  const {catalogDescriptors,mountCatalogRemote,invokeCatalogRemote} = await import('../src/catalog-remote.js');

  const provider = {id:'detached-worker',name:'Detached worker'};
  const efforts = [{id:'low',name:'Low'},{id:'high',name:'High'}];
  const expectedCatalog = {groups:[{...provider,models:[{id:'worker',name:'Worker',reasoning:{efforts}}]}],failures:[],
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
      return {provider:p,id:m,model:m,inputModalities:['text'],reasoning:{efforts}};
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
  const gateway = new TypertGatewayService(host,{});
  class DetachedCatalogReceiver extends Service {
    constructor(ctx) { super(ctx,'delegationRouter'); }
    manager = {status:()=>({enabled:false})};
    modelCatalog(signal) { counts.businessCalls++; return invokeCatalogRemote(this,signal); }
  }
  const receiver = new DetachedCatalogReceiver(host);
  await mountCatalogRemote(receiver);
  await rpcReady;
  const signal = new AbortController().signal;
  const owner = {principal:{kind:'owner'},signal}, guest = {principal:{kind:'detached-guest'},signal};
  const rpc = (method,args,peer=owner,callSignal=signal) => capturedRpc.handler('delegationRouter/'+method,{args},callSignal,peer);

  // The retired draft RPCs must not exist on the service or in the host registry.
  assert.equal(typeof receiver.generateDraft,'undefined');
  assert.equal(typeof receiver.validateDraft,'undefined');
  assert.equal(host.typert.local.list().length,1);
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
  assert.deepEqual(catalogDescriptors().map(value=>value.method),['modelCatalog']);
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
    actualHostCatalogRpc:true,retiredDraftRpcUnregistered:true,catalogOwnerGuard:true,
    ownerRpcEnvelope:true,nonOwnerPolicyRejected:true,nonOwnerBusinessGuardRejected:true,
    sanitizedFailureEnvelope:true,clientCancellation:true,cancellationCode:cancelled.error.code,mountDisposal:true,
    catalogNeverRunsInference:true,liveProfile:false,credentialsRead:false,settingsWrites:0,agentsCreated:0,paidCalls:0,...counts},null,2));
} finally {
  await unmount?.(); await client?.fiber.dispose(); await host?.fiber.dispose();
  hook.deregister(); for (const restore of restores.reverse()) restore(); syncBuiltinESMExports();
}
