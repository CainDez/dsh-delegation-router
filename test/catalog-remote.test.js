import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { registerHooks } from 'node:module';
import { catalogDescriptors, mountCatalogRemote, invokeCatalogRemote } from '../src/catalog-remote.js';

class FakeRemoteError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data; }
}

const idle = () => ({ providers: 0, lists: [], resolved: [], forbidden: [], inference: 0, writes: 0 });
const catalogValue = () => ({
  groups: [{ id: 'worker-provider', name: 'Worker provider', models: [{ id: 'worker', name: 'Worker', inputModalities: ['text'],
    reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } }] }],
  failures: [],
  health: { service: 'mounted', configuration: 'valid', enabled: false, authorization: 'parent-only', allowedRoutes: [], nativeDefault: null }
});
const metadata = (provider, model) => ({ provider, id: model, model, inputModalities: ['text'],
  reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } });

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness({ providers, list, resolve, listProviders } = {}) {
  const calls = idle();
  const api = {
    listProviders() {
      calls.providers++;
      return listProviders ? listProviders() : (providers ?? [{ id: 'worker-provider', name: 'Worker provider' }]);
    },
    listModels(...args) {
      calls.lists.push(args);
      return list ? list(...args) : [{ id: 'worker', name: 'Worker' }];
    },
    async resolveModelInfo(provider, model, signal) {
      calls.resolved.push({ provider, model, signal });
      return resolve ? resolve(provider, model, signal) : metadata(provider, model);
    },
    async prepareCall() { calls.inference++; throw Error('The catalog must never prepare inference'); },
    stream() { calls.inference++; throw Error('The catalog must never stream'); },
    save() { calls.writes++; throw Error('The catalog must never write settings'); },
    update() { calls.writes++; throw Error('The catalog must never write settings'); },
  };
  const llm = new Proxy(api, {
    get(target, key) {
      if (!Object.hasOwn(target, key)) { calls.forbidden.push(key); throw Error('Forbidden service access: ' + String(key)); }
      return target[key];
    }
  });
  return { calls, llm };
}

function remoteHost(llm, principal = { kind: 'owner' }) {
  return { catalogRemoteError: FakeRemoteError, catalogRequests: new Set(), manager:{status:()=>({enabled:false})},
    ctx: { llm, get:()=>undefined, invocation: { peer: { principal } } } };
}

test('owner health separates authorization, native default and config; no credentials or adapter errors escape', async () => {
  const {llm,calls}=harness(), host=remoteHost(llm);
  const selection={allowedRoutes:()=>[{provider:'p',model:'m',apiKey:'private'}],defaultRoute:()=>({provider:'q',model:'n',token:'private'})};
  host.ctx.get=key=>{assert.equal(key,'subagentModelSelection');return selection;};
  const inspect=async()=> (await invokeCatalogRemote(host)).health;
  assert.deepEqual(await inspect(),{service:'mounted',configuration:'valid',enabled:false,authorization:'allowlist',
    allowedRoutes:[{provider:'p',model:'m'}],nativeDefault:{provider:'q',model:'n'}});
  selection.allowedRoutes=()=>undefined;
  assert.equal((await inspect()).authorization,'parent-only');
  host.manager.status=()=>({enabled:false,configurationError:{message:'private'}});
  selection.allowedRoutes=()=>{throw Error('private');};
  selection.defaultRoute=()=>{throw Error('private');};
  assert.deepEqual(await inspect(),{service:'mounted',configuration:'invalid',enabled:false,authorization:'unavailable',allowedRoutes:[],nativeDefault:null});
  assert.equal(calls.writes,0);assert.equal(calls.inference,0);
});

function protocolStub(source) {
  return registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@deepseek-ai/dsh-typert-protocol') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) };
    }
    return next(specifier, context);
  } });
}

test('the settings descriptors bind only catalog and owner pool operations with strict codecs', async () => {
  const module = await import('../src/catalog-remote.js');
  assert.deepEqual(Object.keys(module).sort(), ['catalogDescriptors', 'invokeCatalogRemote', 'mountCatalogRemote']);
  assert.equal(mountCatalogRemote.length, 1);
  assert.equal(invokeCatalogRemote.length, 2);

  const descriptors = catalogDescriptors();
  assert.equal(descriptors.length, 3);
  const [descriptor, pool, review] = descriptors;
  assert.equal(review.id, 'dsh-delegation-router#delegationRouter/reviewSettings');
  assert.deepEqual(review.parameters.map(p => p.codec.typeSymbol), ['dsh-delegation-router#ReviewSettingsRequest']);
  assert.throws(() => review.parameters[0].codec.create().parse({action:'save', approved:true}));
  assert.throws(() => review.result.create().parse({state:'approved'}));
  assert.equal(pool.id, 'dsh-delegation-router#delegationRouter/poolData');
  assert.deepEqual(pool.cancellation, {parameter:'signal'});
  assert.deepEqual(pool.parameters.map(p => [p.name,p.wire,p.source,p.codec.typeSymbol]), [['request','request','json','dsh-delegation-router#PoolDataRequest']]);
  assert.equal(pool.result.typeSymbol, 'dsh-delegation-router#PoolDataResult');
  const request = {action:'summary',revision:0,activeConfigId:'active'};
  assert.equal(pool.parameters[0].codec.create().parse(request), request);
  assert.throws(() => pool.parameters[0].codec.create().parse({...request, generator:{}}));
  assert.throws(() => pool.result.create().parse({records:[]}));
  assert.equal(descriptor.id, 'dsh-delegation-router#delegationRouter/modelCatalog');
  assert.equal(descriptor.service, 'delegationRouter');
  assert.equal(descriptor.namespace, 'delegationRouter');
  assert.equal(descriptor.method, 'modelCatalog');
  assert.deepEqual(descriptor.invocation, { kind: 'direct' });
  assert.deepEqual(descriptor.parameters, []);
  assert.deepEqual(descriptor.cancellation, { parameter: 'signal' });
  assert.equal(descriptor.result.mode, 'strict');
  assert.equal(descriptor.result.typeSymbol, 'dsh-delegation-router#ModelCatalog');

  const parse = descriptor.result.create().parse;
  const value = catalogValue();
  assert.equal(parse(value), value);
  for (const malformed of [null, undefined, 'catalog', 42, [], {}, { groups: [] }, { failures: [] },
    { groups: {}, failures: [] }, { groups: [], failures: {} }]) {
    assert.throws(() => parse(malformed));
  }
  for (const retired of ['generateDraft', 'validateDraft']) {
    assert.equal(descriptors.some(entry => entry.method === retired), false);
  }
});

test('the owner gate rejects unauthenticated and workspace principals before any catalog work', async () => {
  for (const principal of [null, {}, { kind: 'workspace' }, { kind: 'anonymous' }, { kind: 'detached-guest' }]) {
    const { calls, llm } = harness();
    await assert.rejects(invokeCatalogRemote(remoteHost(llm, principal), new AbortController().signal), { code: 'gateway/forbidden' });
    assert.deepEqual(calls, idle());
  }
  const detached = harness();
  const withoutInvocation = { catalogRemoteError: FakeRemoteError, catalogRequests: new Set(), ctx: { llm: detached.llm } };
  await assert.rejects(invokeCatalogRemote(withoutInvocation), { code: 'gateway/forbidden' });
  assert.deepEqual(detached.calls, idle());

  const unmounted = harness();
  const withoutRemoteError = { ctx: { llm: unmounted.llm, invocation: { peer: { principal: { kind: 'owner' } } } } };
  await assert.rejects(invokeCatalogRemote(withoutRemoteError), error => {
    assert.equal(error instanceof FakeRemoteError, false);
    assert.equal(error.message, 'Model catalog RPC is unavailable.');
    return true;
  });
  assert.deepEqual(unmounted.calls, idle());

  const { calls, llm } = harness();
  assert.deepEqual(await invokeCatalogRemote(remoteHost(llm), new AbortController().signal), catalogValue());
  assert.equal(calls.providers, 1);
});

test('a plugin without mounted catalog requests reports CATALOG_UNAVAILABLE without touching the host LLM', async () => {
  const { calls, llm } = harness();
  const host = { catalogRemoteError: FakeRemoteError, ctx: { llm, invocation: { peer: { principal: { kind: 'owner' } } } } };
  await assert.rejects(invokeCatalogRemote(host), error => {
    assert.equal(error.code, 'delegation-router/catalog');
    assert.equal(error.data.code, 'CATALOG_UNAVAILABLE');
    assert.equal(error.message, 'Model catalog RPC is unavailable.');
    return true;
  });
  assert.deepEqual(calls, idle());
});

test('mount is inert without a registry, rejects an incompatible registry and disables the catalog without host LLM methods', async () => {
  const absent = { ctx: { get: () => undefined } };
  await mountCatalogRemote(absent);
  assert.equal(absent.catalogRequests, undefined);
  assert.equal(absent.catalogRemoteError, undefined);
  assert.equal(absent.draftService, undefined);

  const incompatible = { ctx: { get: () => ({}) } };
  await assert.rejects(mountCatalogRemote(incompatible), /Settings RPC registry is incompatible/);

  for (const missing of ['listProviders', 'listModels', 'resolveModelInfo']) {
    const partial = { listProviders() {}, listModels() {}, resolveModelInfo() {} };
    delete partial[missing];
    const warnings = [];
    let registered = 0, effects = 0;
    const host = { ctx: { llm: partial, logger: { warn: text => warnings.push(text) },
      get: () => ({ register() { registered++; } }), effect() { effects++; } } };
    await mountCatalogRemote(host);
    assert.equal(registered, 0);
    assert.equal(effects, 0);
    assert.equal(host.catalogRequests, undefined);
    assert.equal(host.catalogRemoteError, undefined);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /CATALOG_UNAVAILABLE/);
  }
});

test('mount registers the catalog and pool invocations, binds the remote and disposal aborts in-flight lookups', async () => {
  const hooks = protocolStub('export const bindTypertRemote=(service,name)=>({service,name}); export class RemoteError extends Error{constructor(code,message,data){super(message);this.code=code;this.data=data;}}');
  try {
    const { llm } = harness();
    const registered = [], effects = [];
    const host = { ctx: { llm, invocation: { peer: { principal: { kind: 'owner' } } },
      get: () => ({ register(value) { registered.push(value); } }),
      effect(factory) { effects.push(factory()); } } };
    await mountCatalogRemote(host);
    assert.equal(registered.length, 1);
    assert.equal(registered[0].package, 'dsh-delegation-router');
    assert.equal(registered[0].face, 'host');
    assert.deepEqual(registered[0].schemas, []);
    assert.deepEqual(registered[0].model, { services: [], events: [], objects: [] });
    assert.deepEqual(registered[0].invocations.map(value => value.method), ['modelCatalog','poolData','reviewSettings']);
    assert.equal(host.typertRemote.name, 'delegationRouter');
    assert.equal(host.typertRemote.service, host);
    assert.equal(typeof host.catalogRemoteError, 'function');
    assert.ok(host.catalogRequests instanceof Set);
    assert.equal(effects.length, 1);
    assert.equal(host.draftService, undefined);

    // Disposal aborts every in-flight catalog request and clears the registry.
    const entered = deferred(), release = deferred();
    const slow = harness({ resolve: async (provider, model) => { entered.resolve(); await release.promise; return { provider, id: model }; } });
    host.ctx.llm = slow.llm;
    const pending = invokeCatalogRemote(host, new AbortController().signal);
    await entered.promise;
    assert.equal(host.catalogRequests.size, 1);
    for (const dispose of effects) dispose();
    assert.equal(host.catalogRequests.size, 0);
    await assert.rejects(pending, error => {
      assert.equal(error.code, 'delegation-router/catalog');
      assert.equal(error.data.code, 'CATALOG_FAILED');
      return true;
    });
    assert.equal(slow.calls.resolved[0].signal.aborted, true);
    release.resolve();
  } finally {
    hooks.deregister();
  }

  const broken = protocolStub('export const bindTypertRemote=1; export const RemoteError=2;');
  try {
    const { llm } = harness();
    const incompatible = { ctx: { llm, get: () => ({ register() {} }), effect() {} } };
    await assert.rejects(mountCatalogRemote(incompatible), /Settings RPC protocol is incompatible/);
    assert.equal(incompatible.catalogRequests, undefined);
  } finally {
    broken.deregister();
  }
});

test('a successful catalog read returns the bounded projection, runs no inference and writes nothing', async () => {
  const { calls, llm } = harness();
  const host = remoteHost(llm);
  const value = await invokeCatalogRemote(host);
  assert.deepEqual(value, catalogValue());
  assert.equal(catalogDescriptors()[0].result.create().parse(value), value);
  assert.equal(calls.inference, 0);
  assert.equal(calls.writes, 0);
  assert.deepEqual(calls.forbidden, []);
  assert.equal(host.catalogRequests.size, 0);

  const partial = harness({
    providers: [{ id: 'broken', name: 'Broken' }, { id: 'worker-provider', name: 'Worker provider' }],
    list: provider => {
      if (provider === 'broken') throw Error('private adapter detail must not cross the wire');
      return [{ id: 'worker', name: 'Worker' }];
    }
  });
  const result = await invokeCatalogRemote(remoteHost(partial.llm));
  assert.deepEqual(result.groups.map(group => group.id), ['worker-provider']);
  assert.deepEqual(result.failures.map(failure => failure.id), ['broken']);
  assert.equal(JSON.stringify(result).includes('private adapter detail'), false);
  assert.equal(partial.calls.inference, 0);
  assert.equal(partial.calls.writes, 0);
});

test('parent cancellation aborts in-flight metadata, releases its slot and removes listeners', async () => {
  const entered = deferred(), release = deferred();
  const { calls, llm } = harness({ resolve: async (provider, model) => { entered.resolve(); await release.promise; return { provider, id: model }; } });
  const host = remoteHost(llm);
  const parent = new AbortController();
  const pending = invokeCatalogRemote(host, parent.signal);
  await entered.promise;
  assert.equal(host.catalogRequests.size, 1);
  parent.abort();
  await assert.rejects(pending, error => {
    assert.equal(error.code, 'delegation-router/catalog');
    assert.equal(error.data.code, 'CATALOG_FAILED');
    assert.equal(error.message.includes('abort'), false);
    return true;
  });
  assert.equal(calls.resolved[0].signal.aborted, true);
  assert.equal(getEventListeners(parent.signal, 'abort').length, 0);
  assert.equal(host.catalogRequests.size, 0);
  release.resolve();

  const pre = harness();
  const preHost = remoteHost(pre.llm);
  await assert.rejects(invokeCatalogRemote(preHost, AbortSignal.abort()), error => {
    assert.equal(error.code, 'delegation-router/catalog');
    assert.equal(error.data.code, 'CATALOG_FAILED');
    return true;
  });
  assert.deepEqual(pre.calls, idle());
  assert.equal(preHost.catalogRequests.size, 0);
});

test('adapter failures never cross the RPC boundary with their raw text or plausible codes', async () => {
  const secret = 'https://vendor.invalid/?api_key=DO_NOT_EXPOSE';
  for (const listProviders of [
    () => { throw Error(secret); },
    () => { throw Object.assign(new Error(secret), { code: 'NETWORK_FAILURE' }); },
    () => { throw Object.assign(new Error(secret), { code: 'INVALID_PROVIDER_RESPONSE' }); },
    () => null
  ]) {
    const { calls, llm } = harness({ listProviders });
    await assert.rejects(invokeCatalogRemote(remoteHost(llm)), error => {
      assert.equal(error.code, 'delegation-router/catalog');
      assert.equal(error.data.code, 'CATALOG_FAILED');
      assert.equal(error.message.includes('DO_NOT_EXPOSE'), false);
      assert.equal(JSON.stringify({ code: error.code, message: error.message, data: error.data }).includes('DO_NOT_EXPOSE'), false);
      return true;
    });
    assert.equal(calls.inference, 0);
    assert.equal(calls.writes, 0);
  }
});
