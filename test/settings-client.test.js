import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { target } from './pool-fixture.js';

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
const React = {
  Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useSyncExternalStore: (_subscribe, snapshot) => snapshot(), useState: value => [value, () => {}],
  useRef: value => ({ current: value }), useEffect() {}
};
let definition;
vm.runInNewContext(source, { AbortController, window: { __ModuleLoader__: { load: entry => { definition = entry; } } } });
const plugin = definition.factory(() => React);
const copy = value => JSON.parse(JSON.stringify(value));
const t = key => plugin.dictionaries.en[key] ?? key;
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const low = target('m', 'low');
const high = target('m', 'high');
const native = () => ({ groups: [{ id: 'p', models: [
  { id: 'm', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'low' } },
  { id: 'explicit', reasoning: { efforts: [{ id: 'custom' }] } },
  { id: 'plain' }
] }], failures: [] });
async function harness(testContext, overrides = {}) {
  const ui = { schemaVersion: 8, enabled: true, activeConfigId: 'a',
    limits: { ...copy(plugin.emptyDraft().limits), maxActivePerModel: 3 }, configs: [
      { id: 'a', name: 'Alpha pool', pool: { targets: [low], preference: 'balanced' } },
      { id: 'b', name: 'Beta pool', pool: { targets: [high], preference: 'quality' } }
    ], capabilities: [{ provider: 'p', model: 'm', description: 'Keep across pools' }] };
  const value = { ui, auditFile: 'D:/audit/keep.jsonl' };
  let snapshot = { status: 'ready', writable: true, revision: 7, value: copy(value), user: copy(value), ...overrides };
  const listeners = new Set(), pendingTimers = new Map(); let timerId = 0;
  const clock = { setTimeout(fn) { const id = ++timerId; pendingTimers.set(id, fn); return id; }, clearTimeout(id) { pendingTimers.delete(id); } };
  const form = { getSnapshot: () => snapshot, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const h = { pendingTimers, calls: [], mutations: [], loads: 0, catalogResponse: native(),
    current: () => copy(snapshot),
    change(patch, notify = true) { snapshot = { ...snapshot, ...patch }; if (notify) for (const fn of listeners) fn(); },
    mutate: async row => { const user = { ...snapshot.user, ui: copy(row.ops[0].value) }; h.change({ revision: row.revision + 1, user, value: copy(user) }); return { ok: true }; },
    async flushTimers() { const fns = [...pendingTimers.values()]; pendingTimers.clear(); for (const fn of fns) fn(); for (let i = 0; i < 15; i++) await Promise.resolve(); }
  };
  h.ctx = { configForms: { get: () => form, describe: () => ({ async load() { h.loads++; } }) }, remote: {
    models: { catalog: async () => ({ ok: true, value: h.catalogResponse }) },
    settings: { async mutate(ns, ops, revision) { const row = { ns, ops: copy(ops), revision }; h.mutations.push(row); return h.mutate(row); } }
  } };
  h.editor = new plugin.RouterEditor(h.ctx, t, clock);
  h.catalog = new plugin.ModelCatalog(h.ctx);
  h.dispose = () => { h.catalog.dispose(); h.editor.dispose(); };
  testContext.after(h.dispose);
  await h.catalog.load();
  return h;
}
function flatten(node) {
  if (node === undefined || node === null || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node !== 'object') return [node];
  if (typeof node.type === 'function') return flatten(node.type(node.props));
  return [node, ...flatten(node.props?.children)];
}
// The host mounts one settings.section page at a time; RouterView keeps the active page between renders.
const settings = h => flatten(plugin.RouterSettings({ editor: h.editor, catalog: h.catalog, ui: h.ui ??= new plugin.RouterView(), t }));
const viewOf = (h, view) => { (h.ui ??= new plugin.RouterView()).go(view); return settings(h); };
const page = (nodes, view) => nodes.find(node => node?.props?.['data-router-view'] === view);
const backButton = nodes => nodes.find(node => node?.type === 'button' && node.props.className === 'dr-back');
const findButton = (nodes, key) => nodes.find(node => node?.type === 'button' && node.props.children.includes(t(key)));
const flush = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
const mountedHealth = () => ({ service: 'mounted', configuration: 'valid', enabled: true, authorization: 'allowlist',
  allowedRoutes: [{ provider: 'p', model: 'm' }], nativeDefault: { provider: 'other', model: 'native' } });
const healthText = h => flatten(settings(h).find(row => row?.props?.['data-router-health'])).filter(item => typeof item === 'string').join(' ');
const routeCheck = (h, id = JSON.stringify(['p', 'm', 'low'])) => settings(h).find(row => row?.props?.['data-route-check'] === id);
const check = (h, id) => flatten(routeCheck(h, id)).filter(item => typeof item === 'string');

test('global delegation advice is visible, autosaves independently and survives pool changes', async context => {
  const h = await harness(context), before = h.current().user.ui;
  const select = h => settings(h).find(node => node?.type === 'select' && node.props['aria-label'] === t('tendency'));
  const old = select(h); assert.equal(old.props.value, 'autonomous'); assert.equal(h.mutations.length, 0);
  assert.equal(select(await harness(context, {value:{},user:{}})).props.value, 'balanced');
  assert.equal(select(await harness(context, {writable:false})).props.disabled, true);
  const modes = flatten(old).filter(node => node?.type === 'option').map(node => node.props.value);
  assert.deepEqual(modes, ['autonomous','conservative','balanced','proactive','independent_review']);
  old.props.onChange({target:{value:'quality'}}); assert.equal(h.pendingTimers.size,0);
  old.props.onChange({target:{value:'proactive'}}); assert.ok(settings(h).includes(t('tendencyHelp_proactive')));
  await h.flushTimers(); assert.deepEqual(h.current().user.ui,{...before,delegationTendency:'proactive'});
  assert.equal(await h.editor.switchConfig('b'),true); assert.equal(select(h).props.value,'proactive');
  old.props.onChange({target:{value:'conservative'}}); await h.flushTimers(); assert.equal(h.mutations.length,2);
  assert.deepEqual(h.current().user.ui.configs,before.configs);
  const preview={target:{id:'b',name:'Beta'},changes:{delegationTendency:{before:'proactive',after:'independent_review'}}};
  const summary=flatten(plugin.ReviewDiff({preview,t})).filter(x=>typeof x==='string').join(' ');
  assert.ok(summary.includes(t('tendency_proactive')+' → '+t('tendency_independent_review')));
  assert.ok(summary.includes(t('tendencyScope'))); assert.ok(!summary.includes(t('chatEditedPool')));
});

test('only the colon-key owner remote can attest health; native defaults never authorize or change pool targets', async context => {
  const h = await harness(context), before = h.current();
  h.catalogResponse.health = mountedHealth();
  await h.catalog.load();
  assert.equal(h.catalog.getSnapshot().health, undefined);
  assert.ok(healthText(h).includes(t('serviceUnknown'))); assert.ok(check(h).includes(t('routeUnknown')));
  const health = mountedHealth(); health.secret = 'not-for-client'; health.allowedRoutes[0].apiKey = 'not-for-client';
  h.ctx.get = key => {
    assert.equal(key, 'remote:delegationRouter');
    return { modelCatalog: async () => ({ ok: true, value: { ...native(), health } }) };
  };
  await findButton(settings(h), 'healthRefresh').props.onClick();
  assert.deepEqual(copy(h.catalog.getSnapshot().health), mountedHealth());
  for (const label of ['serviceMounted', 'configValid', 'authList', 'poolNativeScope']) assert.ok(healthText(h).includes(t(label)));
  assert.ok(healthText(h).includes('other / native')); assert.ok(check(h).includes(t('routeAllowed')));
  assert.ok(check(h).includes(t('routeMatch')));
  assert.equal(healthText(h).includes(t('poolDenied')), false);
  health.allowedRoutes = [{ provider: 'p', model: 'm', efforts: ['high'] }];
  await h.catalog.load(); assert.ok(check(h).includes(t('routeDenied')));
  assert.ok(healthText(h).includes(t('poolDenied')));
  health.allowedRoutes = [{ provider: 'other', model: 'm' }]; health.nativeDefault = { provider: 'p', model: 'm' };
  await h.catalog.load(); assert.ok(check(h).includes(t('routeDenied')));
  assert.ok(healthText(h).includes(t('poolDenied')));
  assert.match(settings(h).find(row => row?.props?.['data-router-health']).props.className, /is-error/);
  for (const authorization of ['parent-only', 'unavailable']) {
    health.authorization = authorization; health.allowedRoutes = []; await h.catalog.load();
    assert.equal(healthText(h).includes(t('poolDenied')), false);
    assert.ok(check(h).includes(t(authorization === 'parent-only' ? 'routeParent' : 'routeUnknown')));
    assert.equal(check(h).includes(t('routeAllowed')), false);
    assert.ok(healthText(h).includes(t(authorization === 'parent-only' ? 'authParent' : 'authUnavailable')));
  }
  assert.deepEqual(h.current(), before); assert.equal(h.mutations.length, 0); assert.equal(h.pendingTimers.size, 0);
});

test('invalid health, stale effort, failed providers and lost connection never report an available route', async context => {
  const h = await harness(context), before = h.current();
  let value = { ...native(), health: mountedHealth() };
  h.ctx.remote.delegationRouter = { modelCatalog: async () => ({ ok: true, value }) };
  for (const bad of [{ service: 'missing' }, { authorization: 'unknown' }, { allowedRoutes: [] },
    { allowedRoutes: [{ provider: 'p' }] }, { authorization: 'parent-only' }, { nativeDefault: {} },
    { allowedRoutes: [{ provider: 'p', model: 'm', efforts: [123] }] },
    { allowedRoutes: [...mountedHealth().allowedRoutes, ...mountedHealth().allowedRoutes] }]) {
    value.health = { ...mountedHealth(), ...bad }; await h.catalog.load();
    assert.ok(healthText(h).includes(t('serviceUnknown'))); assert.ok(check(h).includes(t('routeUnknown')));
  }
  value.health = { ...mountedHealth(), configuration: 'invalid' };
  value.groups[0].models[0].reasoning.efforts = [{ id: 'high' }];
  await h.catalog.load(); assert.ok(check(h).includes(t('routeEffort'))); assert.ok(healthText(h).includes(t('configInvalid')));
  value.groups = []; value.health = { ...mountedHealth(), enabled: false }; await h.catalog.load();
  assert.ok(check(h).includes(t('routeAbsent'))); assert.ok(healthText(h).includes(t('configMismatch')));
  value.failures = [{ id: 'p', message: 'sensitive-provider-error' }]; await h.catalog.load();
  assert.ok(check(h).includes(t('routeUnchecked'))); assert.ok(healthText(h).includes(t('catalogPartial')));
  assert.doesNotMatch(JSON.stringify(h.catalog.getSnapshot()), /sensitive-provider-error/);
  const stale = deferred(); h.ctx.remote.delegationRouter.modelCatalog = () => stale.promise;
  const old = h.catalog.load(); await flush(); assert.equal(h.catalog.getSnapshot().health, undefined);
  delete h.ctx.remote.delegationRouter; h.catalog.resetConnection(); await h.catalog.inFlight.promise;
  stale.resolve({ ok: true, value: { ...native(), health: mountedHealth() } }); await old;
  assert.ok(healthText(h).includes(t('serviceUnknown'))); assert.ok(check(h).includes(t('routeUnknown')));
  assert.deepEqual(h.current(), before); assert.equal(h.mutations.length, 0);
});

test('staged choices show their own effort and authorization without changing pool health', async context => {
  const h = await harness(context), health = mountedHealth();
  h.ctx.remote.delegationRouter = { modelCatalog: async () => ({ ok: true, value: { ...native(), health } }) };
  await h.catalog.load();
  const field = key => settings(h).find(row => row?.type === 'select' && row.props['aria-label'] === t(key));
  const select = model => field('chooseModel').props.onChange({ target: { value: plugin.modelKey(target(model)) } });
  select('explicit');
  assert.ok(check(h, 'staged').includes(t('routePendingEffort'))); assert.equal(check(h, 'staged').includes(t('routeEffort')), false);
  assert.ok(check(h, 'staged').includes(t('routeDenied'))); assert.equal(healthText(h).includes(t('poolDenied')), false);
  assert.equal(findButton(settings(h), 'poolAdd').props.disabled, true);
  health.allowedRoutes.push({ provider: 'p', model: 'explicit' }); await h.catalog.load();
  assert.doesNotMatch(routeCheck(h, 'staged').props.className, /dr-text-error/);
  select('plain'); assert.equal(field('effort').props.value, plugin.effortKey(null));
  assert.ok(check(h, 'staged').includes(t('routeMatch'))); assert.ok(check(h).includes(t('routeAllowed')));
  assert.deepEqual(copy(h.editor.getSnapshot().draft.pool.targets), [low]);
  assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.mutations.length, 0); assert.equal(h.pendingTimers.size, 0);
});

test('health checks distinguish pending edits from effective pools and do not trigger writes', async context => {
  const h = await harness(context);
  h.ctx.remote.delegationRouter = { modelCatalog: async () => ({ ok: true, value: { ...native(), health: mountedHealth() } }) };
  await h.catalog.load(); h.editor.edit(next => { next.pool.instruction = 'Changed'; });
  await h.catalog.load(); assert.ok(healthText(h).includes(t('configPending')));
  assert.equal(h.mutations.length, 0); assert.equal(h.pendingTimers.size, 1);
  await h.flushTimers(); assert.equal(h.mutations.length, 1); assert.ok(healthText(h).includes(t('configValid')));
  assert.equal(h.mutations[0].ops[0].value.schemaVersion, 8);
  assert.deepEqual(Object.keys(h.mutations[0].ops[0].value.limits).sort(), ['maxActivePerModel', 'metadataTimeoutMs']);
  assert.equal(Object.hasOwn(h.mutations[0].ops[0].value, 'health'), false);
});

test('routing off needs a confirmed service setting and never implies native delegation is disabled', async context => {
  const h = await harness(context, { value: {}, user: {} });
  assert.equal(settings(h).includes(t('routingOff')), false);
  h.ctx.remote.delegationRouter = { modelCatalog: async () => ({ ok: true, value: { ...native(), health: { ...mountedHealth(), enabled: false } } }) };
  await h.catalog.load(); assert.ok(settings(h).includes(t('routingOff')));
  for (const key of ['workspaceIntro', 'routingScope', 'executionEvidence']) assert.ok(settings(h).includes(t(key)));
  for (const locale of Object.values(plugin.dictionaries)) {
    assert.match(locale.workspaceIntro, /routed_subagent/);
    assert.match(locale.routingScope, /subagent .*subagent_fork.*(当前步骤之前|before the current step)/);
    assert.match(locale.executionEvidence, /router_status.*(首条请求|first child request)/);
    assert.match(locale.poolNativeScope, /不代表授权|nor grants authorization/i);
  }
  assert.equal(h.mutations.length, 0);
});

function mountPlugin(h, mount, instance = plugin) {
  const effects = [], registrations = [], requests = [];
  h.ctx.remote.$mount = request => { requests.push(request); return mount(request); };
  const ctx = { ...h.ctx,
    locale: { bind: () => t, register: () => () => {} },
    slots: { inject: (_name, fn) => fn(), register: (meta, component) => { registrations.push({ meta, component }); return () => {}; } },
    on() {}, effect(fn) { const off = fn(); effects.push(off); return off; }
  };
  instance.apply(ctx);
  let cleanup;
  return { requests, props: registrations[0].component({ view: 'page' }).props,
    review: registrations.find(row => row.meta.id === 'delegation-router-review').component,
    dispose() { return cleanup ??= (async () => { for (const off of effects.reverse()) await off?.(); })(); }
  };
}

test('owner review keeps inactive pool changes separate from the actual routing selection', () => {
  const active = { id: 'a', name: 'Alpha', targets: [high], preference: 'quality', experience: false };
  const routing = { before: { ...active, enabled: false }, after: { ...active, enabled: true } };
  const target = { id: 'b', name: 'Beta' };
  const createPool = { sourceIds: [], preset: { ...target, pool: { targets: [], preference: 'balanced' } } };
  for (const change of [{ createPool }, { pool: { targets: { before: [], after: [low] } } }]) {
    const preview = { target, changes: { ...change, routing }, grants: change.createPool ? [] : [{ kind: 'allow', count: 1 }] };
    const nodes = flatten(plugin.ReviewDiff({ preview, t }));
    const section = (field, id) => flatten(nodes.find(n => n?.props?.[field] === id)).filter(n => typeof n === 'string').join(' ');
    const edited = section('data-review-target', 'b'), selected = section('data-review-routing', 'a');
    assert.ok(edited.includes('Beta (b)')); assert.ok(!edited.includes('Alpha (a)'));
    assert.ok(edited.includes(change.createPool ? t('chatEnabled') + ': 0' : t('chatAllow') + ': 1'));
    assert.ok(selected.includes('Alpha (a)')); assert.ok(selected.includes(t('chatEnabled') + ': 1'));
    assert.ok(selected.includes('p / m · high')); assert.ok(!selected.includes(t('chatAllow')));
    assert.ok(nodes.some(n => typeof n === 'string' && n.includes(t('chatOff') + ' → Alpha (a) · ' + t('chatOn'))));
  }
});

test('owner review distinguishes a blank pool, one copy source and unsupported legacy sources', () => {
  const target = { id: 'new', name: 'New pool' };
  for (const dictionary of Object.values(plugin.dictionaries)) {
    const t = key => { assert.ok(dictionary[key], key); return dictionary[key]; };
    for (const sourceIds of [[], ['a'], ['a', 'b'], ['a', 'a']]) {
      const changes = { createPool: { sourceIds, preset: { ...target, pool: { targets: [], preference: 'balanced' } } } };
      const nodes = flatten(plugin.ReviewDiff({ preview: { target, changes }, t }));
      const sourceSummary = t('chatCopySource') + ': a';
      assert.equal(nodes.includes(t('chatBlank')), sourceIds.length === 0);
      assert.equal(nodes.includes(sourceSummary), sourceIds.length === 1);
      assert.equal(nodes.includes(t('chatSourceInvalid')), sourceIds.length > 1);
      assert.deepEqual(JSON.parse(nodes.find(node => node?.type === 'pre').props.children[0]), changes);
    }
  }
});

test('owner confirmation cannot send a legacy multi-source write, but can cancel that review', async context => {
  const key = { sessionId: 'session', callId: 'call', previewId: 'preview' }, formKey = 'form';
  const target = { id: 'new', name: 'New pool' };
  for (const sourceIds of [[], ['a'], ['a', 'b'], ['a', 'a']]) {
    const h = await harness(context), calls = [], active = { key };
    h.ctx.remote.delegationRouter = { reviewSettings: async request => { calls.push(copy(request)); return { ok: true, value: { state: 'cancelled' } }; } };
    const changes = { createPool: { sourceIds, preset: { ...target, pool: { targets: [], preference: 'balanced' } } } };
    const ready = { active, data: { preview: { target, changes }, formKey }, deadline: Date.now() + 1000 };
    // Seed the already fetched owner form; the real plugin callback makes the RPC decision.
    let stateCall = 0;
    const instance = definition.factory(() => ({ ...React, useRef: () => ({ current: active }),
      useReducer: () => [0, () => {}], useState: value => [++stateCall === 2 ? ready : value, () => {}] }));
    const mounted = mountPlugin(h, async () => () => {}, instance); context.after(() => mounted.dispose());
    const nodes = flatten(mounted.review({ sessionId: key.sessionId, useProjection: () => key }));
    const save = findButton(nodes, 'chatSave'), cancel = findButton(nodes, 'chatCancel');
    assert.equal(save.props.disabled, sourceIds.length > 1); assert.equal(cancel.props.disabled, false);
    await save.props.onClick(); // even a captured callback from a disabled button cannot transmit
    if (sourceIds.length > 1) { assert.deepEqual(calls, []); await cancel.props.onClick(); }
    assert.deepEqual(calls, [{ ...key, formKey, action: sourceIds.length > 1 ? 'cancel' : 'save' }]);
  }
});

test('owner review distinguishes expired or superseded forms, lost receipts, denied models and effective routing', () => {
  for (const [result, key] of [
    [undefined, 'chatUnknown'], [{state:'unverified'},'chatUnknown'], [{state:'unavailable'},'chatEnded'],
    [{state:'not-saved',code:'CONFIG_PREVIEW_STALE'},'chatStale'], [{state:'cancelled'},'chatCancelled'],
    [{state:'not-saved',code:'CONFIG_BUSY'},'saveBusy'], [{state:'not-saved',code:'CONFIG_ROUTE_UNAUTHORIZED'},'chatDenied'],
    [{state:'saved'},'chatPending'], [{state:'saved',routing:{state:'pending'}},'chatPending'],
    [{state:'saved',routing:{state:'active'}},'chatLive'], [{state:'saved',routing:{state:'disabled'}},'chatDisabled'],
    [{state:'saved',routing:{state:'restricted'}},'chatRestricted'],
  ]) {
    assert.equal(plugin.reviewMessage(result),key);
    for (const locale of Object.values(plugin.dictionaries)) assert.ok(locale[key]);
  }
});

test('RPC mount descriptors bind cancellation and async disposal releases exactly once before or after mount resolves', async testContext => {
  for (const late of [false, true]) {
    const h = await harness(testContext), gate = deferred(); const service = h.ctx.remote.delegationRouter;
    delete h.ctx.remote.delegationRouter;
    const mounted = mountPlugin(h, () => gate.promise); let releases = 0;
    testContext.after(() => mounted.dispose());
    assert.equal(Object.hasOwn(mounted.props, 'generator'), false);
    assert.equal(mounted.requests.length, 1);
    const request = copy(mounted.requests[0]); assert.equal(request.package, 'dsh-delegation-router');
    assert.deepEqual(request.descriptors.map(row => [row.service, row.method, row.cancellation.parameter]), [
      ['delegationRouter', 'modelCatalog', 'signal'], ['delegationRouter', 'poolData', 'signal'], ['delegationRouter', 'reviewSettings', 'signal']
    ]);
    let cleanup;
    if (late) cleanup = mounted.dispose();
    h.ctx.remote.delegationRouter = service;
    gate.resolve(async () => { await Promise.resolve(); releases++; delete h.ctx.remote.delegationRouter; });
    await flush();
    if (!late) { cleanup = mounted.dispose(); }
    await cleanup; await mounted.dispose(); assert.equal(releases, 1);
    assert.equal(mounted.props.catalog.disposed, true);
  }
});

test('settings navigation shows only pool details by default and does not write settings', async testContext => {
  const h = await harness(testContext, {}), before = h.current();
  const views = nodes => nodes.filter(node => node?.props?.['data-router-view']).map(node => node.props['data-router-view']);
  let nodes = settings(h);
  assert.deepEqual(views(nodes), ['main']);
  assert.ok(nodes.some(row => row?.props?.['data-autosave']));
  for (const view of ['presets', 'advanced', 'capabilities', 'main']) {
    nodes = viewOf(h, view);
    assert.deepEqual(views(nodes), [view]);
    // Every page carries the one autosave status and no manual commit, retry, refresh or discard control.
    assert.equal(nodes.filter(row => row?.props?.['data-autosave']).length, 1, view);
    for (const key of ['save', 'add', 'retry', 'refresh', 'cancel']) {
      assert.equal(nodes.some(row => row?.type === 'button' && row.props.children.includes(t(key))), false, view + ' ' + key);
    }
    if (view === 'main') continue;
    backButton(nodes).props.onClick();
    assert.deepEqual(views(settings(h)), ['main']);
  }
  assert.ok(settings(h).includes(t('sessionToolHint')));
  assert.ok(settings(h).some(row => row?.props?.['data-pool-home']));
  assert.equal(h.pendingTimers.size, 0);
  assert.deepEqual(h.current(), before);
  assert.equal(h.editor.getSnapshot().dirty, false);
  assert.equal(h.mutations.length, 0); assert.equal(h.calls.length, 0);
});

test('real RemoteResult transport failures preserve unknown-write fences for pool edits', async testContext => {
  const failures = [
    { ok: false, error: { code: 'gateway/internal', message: 'Request timed out' } },
    { ok: false, error: { code: 'gateway/internal', message: 'settings namespace was disposed after the mutate' } },
    { ok: false, error: { code: 'gateway/cancelled', message: 'request cancelled' } },
    { ok: false, error: { code: 'cancelled', message: 'cancelled' } },
    { ok: false, error: { code: 'future/unknown', message: 'unknown outcome' } },
    { ok: false, error: { message: 'missing error code' } },
    { ok: 'true' },
    undefined
  ];
  for (const response of failures) {
    const h = await harness(testContext);
    h.mutate = async () => response;
    h.editor.edit(next => { next.pool.instruction = 'Pool unknown outcome'; });
    await h.flushTimers();
    assert.equal(h.mutations.length, 1); const desired = copy(h.mutations[0].ops[0].value);
    assert.equal(h.editor.getSnapshot().receiptUnverified, true); assert.deepEqual(copy(h.editor.pendingDesired), desired);
    assert.equal(h.editor.getSnapshot().error, response?.error?.message ?? t('writeUncertain'));
    assert.equal(h.editor.edit(next => { next.enabled = false; }), false); assert.equal(await h.editor.save(), false);
    const nodes = settings(h);
    assert.equal(nodes.some(row => row?.type === 'button' && row.props.children.includes(t('retry'))), false);
    await h.editor.reload(); assert.equal(h.editor.getSnapshot().receiptUnverified, true);
    await h.flushTimers(); assert.equal(h.mutations.length, 1);
    // Explicit reload can acknowledge the original write later, never issuing a new one.
    const document = { ...h.current().user, ui: desired };
    h.change({ revision: 8, value: copy(document), user: copy(document) }); await h.editor.reload();
    assert.equal(h.editor.getSnapshot().receiptUnverified, false); assert.equal(h.editor.getSnapshot().saved, true);
    assert.equal(h.editor.pendingDesired, undefined); assert.equal(h.mutations.length, 1);
  }
});

test('only recognized explicit rejection RemoteResult codes release the no-write receipt fence', async testContext => {
  for (const code of ['settings/rejected', 'settings/conflict', 'gateway/bad-request']) {
    const h = await harness(testContext); h.mutate = async () => ({ ok: false, error: { code, message: 'host explicitly refused' } });
    h.editor.edit(next => { next.pool.instruction = 'Refused edit'; });
    assert.equal(await h.editor.save(), false); assert.equal(h.editor.getSnapshot().receiptUnverified, false);
    assert.equal(h.editor.pendingDesired, undefined); assert.equal(h.editor.getSnapshot().dirty, true);
    assert.equal(h.editor.getSnapshot().conflicted, code === 'settings/conflict');
    // A CAS conflict adopts the conflict notice; other explicit refusals keep the host message.
    assert.equal(h.editor.getSnapshot().error, code === 'settings/conflict' ? t('conflict') : 'host explicitly refused');
  }
});
