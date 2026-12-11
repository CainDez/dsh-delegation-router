import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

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
const low = { provider: 'p', model: 'm', effort: 'low' };
const high = { provider: 'p', model: 'm', effort: 'high' };
const native = () => ({ groups: [{ id: 'p', models: [
  { id: 'm', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'low' } },
  { id: 'explicit', reasoning: { efforts: [{ id: 'custom' }] } },
  { id: 'plain' }
] }], failures: [] });
async function harness(testContext, overrides = {}) {
  const ui = { schemaVersion: 5, enabled: true, candidates: [{ id: 'retired', name: 'Old pool', ...low }], activeConfigId: 'a',
    limits: { ...copy(plugin.emptyDraft().limits), maxActivePerModel: 3 }, configs: [
      { id: 'a', name: 'Alpha preset', candidates: [{ id: 'old', name: 'Existing', ...low, description: 'Keep until confirmed' }], defaultCandidateId: 'old' },
      { id: 'b', name: 'Beta preset', candidates: [{ id: 'beta', name: 'Other preset profile', ...high, description: 'Never overwrite' }], defaultCandidateId: 'beta' }
    ] };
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
    session: { modelCatalog: async () => ({ ok: true, value: h.catalogResponse }) },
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
function mountPlugin(h, mount) {
  const effects = [], registrations = [], requests = [];
  h.ctx.remote.$mount = request => { requests.push(request); return mount(request); };
  const ctx = { ...h.ctx,
    locale: { bind: () => t, register: () => () => {} },
    slots: { inject: (_name, fn) => fn(), register: (_meta, component) => { registrations.push(component); return () => {}; } },
    on() {}, effect(fn) { const off = fn(); effects.push(off); return off; }
  };
  plugin.apply(ctx);
  let cleanup;
  return { requests, props: registrations[0]({ view: 'page' }).props,
    dispose() { return cleanup ??= (async () => { for (const off of effects.reverse()) await off?.(); })(); }
  };
}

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
      ['delegationRouter', 'modelCatalog', 'signal']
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

test('settings navigation shows only preset details by default and does not write settings', async testContext => {
  const h = await harness(testContext, {}), before = h.current();
  const views = nodes => nodes.filter(node => node?.props?.['data-router-view']).map(node => node.props['data-router-view']);
  let nodes = settings(h);
  assert.deepEqual(views(nodes), ['main']);
  assert.ok(nodes.some(row => row?.props?.['data-autosave']));
  for (const view of ['presets', 'advanced', 'main']) {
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
  assert.equal(h.pendingTimers.size, 0);
  assert.deepEqual(h.current(), before);
  assert.equal(h.editor.getSnapshot().dirty, false);
  assert.equal(h.mutations.length, 0); assert.equal(h.calls.length, 0);
});

test('real RemoteResult transport failures preserve unknown-write fences for manual saves', async testContext => {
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
    h.editor.edit(next => { next.candidates[0].name = 'Manual unknown outcome'; });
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
    h.editor.edit(next => { next.candidates[0].name = 'Refused edit'; });
    assert.equal(await h.editor.save(), false); assert.equal(h.editor.getSnapshot().receiptUnverified, false);
    assert.equal(h.editor.pendingDesired, undefined); assert.equal(h.editor.getSnapshot().dirty, true);
    assert.equal(h.editor.getSnapshot().conflicted, code === 'settings/conflict');
    // A CAS conflict adopts the conflict notice; other explicit refusals keep the host message.
    assert.equal(h.editor.getSnapshot().error, code === 'settings/conflict' ? t('conflict') : 'host explicitly refused');
  }
});
