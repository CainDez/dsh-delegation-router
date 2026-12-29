import test from 'node:test';
import { role, singlePreset, target } from './direct-fixture.js';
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
vm.runInNewContext(source, { window: { __ModuleLoader__: { load: entry => { definition = entry; } } } });
const plugin = definition.factory(() => React);
const copy = value => JSON.parse(JSON.stringify(value));
const translate = key => plugin.dictionaries.en[key] ?? key;
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function fakeClock() {
  let now = 0, serial = 0;
  const pending = new Map(), callbacks = new Map();
  return {
    pending, callbacks,
    setTimeout(fn, delay) { const id = ++serial; pending.set(id, { at: now + delay, fn }); callbacks.set(id, fn); return id; },
    clearTimeout(id) { pending.delete(id); },
    latest() { return callbacks.get(serial); },
    async tick(ms) {
      const target = now + ms;
      while (true) {
        const due = [...pending].filter(([, row]) => row.at <= target).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        now = due[1].at; pending.delete(due[0]); due[1].fn(); await flush();
      }
      now = target; await flush();
    }
  };
}
const storedUI = () => singlePreset({ ...copy(plugin.emptyDraft()),
  defaultModel: target('m', 'low'), manualModels: [target('m', 'high'), target('extra')], roles: [role('Fast')] });
function harness(t, options = {}) {
  const clock = fakeClock(), mutations = [], listeners = new Set();
  const value = options.value ?? { ui: storedUI() };
  let snapshot = { status: 'ready', writable: true, revision: 7, value: copy(value), user: copy(value), ...options };
  const notify = () => { for (const fn of listeners) fn(); };
  const form = { getSnapshot: () => snapshot, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const h = { clock, mutations, current: () => snapshot, loads: 0,
    // The native mirror keeps the view it currently holds. A read only proves a newer
    // document when that view object really changes, so stale-ready mirrors are modelled.
    mirror: { status: 'ready', view: 'view-0' },
    frozen: false,
    change(patch, emit = true) { snapshot = { ...snapshot, ...patch }; if (emit) notify(); },
    ack(row, effective) {
      const user = { ...copy(snapshot.user), ui: copy(row.ops[0].value) };
      h.change({ revision: row.revision + 1, user, value: effective ?? copy(user) });
    },
    mutate: async row => { h.ack(row); return { ok: true }; },
    load: async () => {},
    dispose() { h.editor.dispose(); }
  };
  h.ctx = { configForms: { get: () => form, describe: () => ({
      async load() { h.loads++; await h.load(); if (!h.frozen) h.mirror = { status: 'ready', view: 'view-' + h.loads }; },
      getSnapshot: () => h.mirror }) },
    remote: { settings: { async mutate(ns, ops, revision) { const row = { ns, ops: copy(ops), revision }; mutations.push(row); return await h.mutate(row); } } } };
  h.editor = new plugin.RouterEditor(h.ctx, translate, clock);
  t.after(() => h.dispose());
  return h;
}
const rename = (h, name) => h.editor.edit(next => { next.roles[0].name = name; });
function flatten(node) {
  if (node === null || node === undefined || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node !== 'object') return [node];
  if (typeof node.type === 'function') return flatten(node.type(node.props));
  return [node, ...flatten(node.props?.children)];
}
// RouterView retains the settings page and role editor between callback inspections.
const page = h => flatten(plugin.RouterSettings({ editor: h.editor, ui: h.ui ??= new plugin.RouterView(), t: translate }));
const button = (h, key) => page(h).find(node => node?.type === 'button' && node.props.children.includes(translate(key)));
const nameInput = h => page(h).find(node => node?.type === 'input' && node.props['aria-label'] === translate('roleName'));
const openEditor = (h, id = 'review') => {
  const row = page(h).find(node => node?.props?.['data-role-id'] === id);
  assert.ok(row, 'role ' + id + ' must be listed on the main page');
  row.props.onClick();
};

test('initial empty drafts, subscription refresh and reload never autosave', async t => {
  const h = harness(t, { value: {}, user: {} });
  assert.equal(h.editor.getSnapshot().dirty, false);
  h.change({ revision: 8 }); await h.editor.reload(); await h.clock.tick(6000);
  assert.equal(h.mutations.length, 0); assert.equal(h.clock.pending.size, 0);
});

test('600ms trailing debounce submits only the latest draft and revision once', async t => {
  const h = harness(t); rename(h, 'first'); await h.clock.tick(599);
  assert.equal(h.mutations.length, 0); rename(h, 'latest'); await h.clock.tick(599);
  assert.equal(h.mutations.length, 0); await h.clock.tick(1);
  assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].revision, 7);
  const written = h.mutations[0].ops[0].value;
  assert.equal(written.schemaVersion, 7);
  assert.equal(written.configs[0].roles[0].name, 'latest');
  assert.equal(Object.hasOwn(written, 'candidates'), false);
  assert.deepEqual(h.mutations[0].ops.map(row => [row.op, row.path]), [['set', ['ui']]]);
  assert.equal(h.editor.getSnapshot().saved, true); assert.equal(h.editor.getSnapshot().autosavePaused, false);
  await h.clock.tick(6000); assert.equal(h.mutations.length, 1);
});

test('valid to invalid edits cancel old work; only a repaired draft saves', async t => {
  const h = harness(t); rename(h, 'valid'); await h.clock.tick(599); rename(h, '');
  await h.clock.tick(6000); assert.equal(h.mutations.length, 0); assert.equal(h.clock.pending.size, 0);
  rename(h, 'repaired'); await h.clock.tick(600); assert.equal(h.mutations.length, 1);
  assert.equal(h.mutations[0].ops[0].value.configs[0].roles[0].name, 'repaired');
});

test('missing defaults, duplicate manual targets and invalid limits never enter the autosave queue', async t => {
  for (const invalidate of [
    next => { next.enabled = true; delete next.defaultModel; },
    next => { next.manualModels[1] = { ...next.manualModels[0] }; },
    ...['maxActivePerModel', 'metadataTimeoutMs'].flatMap(key =>
      [0, -1, 1.5, '', '2', null, key === 'metadataTimeoutMs' ? 600001 : 1000001].map(value => next => { next.limits[key] = value; })),
    next => { next.limits.maxPendingStarts = 2; },
    next => { next.limits.maxCreationsPerParent = 3; },
    next => { next.enabled = 'true'; },
    next => { next.defaultModel.effort = ''; },
    next => { next.manualModels[0].unexpected = true; },
    next => { next.roles[0].levels[0].extra = 'unknown key'; },
    next => { next.extra = true; },
    next => { next.limits.unknown = 5; },
    next => { next.unexpected = []; },
    next => { delete next.defaultModel.provider; }
  ]) {
    const h = harness(t); h.editor.edit(invalidate); await h.clock.tick(1200);
    assert.equal(h.mutations.length, 0); assert.equal(h.clock.pending.size, 0);
  }
});

test('inclusive limit boundaries and omitted limits save without coercion', async t => {
  for (const boundary of [1, 'maximum', 'omitted']) {
    const h = harness(t);
    h.editor.edit(next => {
      if (boundary === 'omitted') delete next.limits;
      else for (const key of Object.keys(next.limits)) next.limits[key] = boundary === 1 ? 1 : key === 'metadataTimeoutMs' ? 600000 : 1000000;
    });
    const desired = copy(h.editor.getSnapshot().draft);
    await h.clock.tick(600); assert.equal(h.mutations.length, 1);
    const { schemaVersion, configs, candidates: pool, limits, enabled } = h.mutations[0].ops[0].value;
    assert.equal(schemaVersion, 7);
    assert.equal(pool, undefined);
    assert.deepEqual(configs[0].manualModels, desired.manualModels);
    assert.deepEqual(configs[0].defaultModel, desired.defaultModel);
    assert.deepEqual(configs[0].roles, desired.roles);
    assert.equal(enabled, desired.enabled);
    assert.deepEqual(limits, desired.limits);
    assert.equal(h.editor.getSnapshot().saved, true);
  }
});

test('native IME handlers cancel pending saves until composition end plus 600ms', async t => {
  const h = harness(t); rename(h, 'before');
  openEditor(h);
  const input = nameInput(h);
  input.props.onCompositionStart(); input.props.onChange({ target: { value: '中文输入中' } });
  await h.clock.tick(6000); assert.equal(h.mutations.length, 0); assert.equal(await h.editor.save(), false);
  input.props.onCompositionEnd(); await h.clock.tick(599); assert.equal(h.mutations.length, 0);
  await h.clock.tick(1); assert.equal(h.mutations.length, 1);
  assert.equal(h.mutations[0].ops[0].value.configs[0].roles[0].name, '中文输入中');
});

test('explicit refusal keeps the dirty draft in the same generation and only the next real edit requeues', async t => {
  const h = harness(t); h.mutate = async () => ({ ok: false, error: { code: 'settings/rejected', message: 'original refusal' } });
  const generation = h.editor.generation;
  rename(h, 'refused'); await h.clock.tick(600);
  let state = h.editor.getSnapshot();
  assert.equal(state.receiptUnverified, false); assert.equal(state.dirty, true); assert.equal(state.autosavePaused, true);
  assert.equal(state.conflicted, false); assert.equal(state.error, 'original refusal');
  assert.equal(state.draft.roles[0].name, 'refused');
  assert.equal(h.editor.generation, generation); // an explicit refusal never starts a new generation
  assert.equal(h.mutations.length, 1);
  // No button, notification or timer may resend the refused write.
  assert.equal(button(h, 'retry'), undefined); assert.equal(button(h, 'refresh'), undefined); assert.equal(button(h, 'cancel'), undefined);
  h.change({}); await h.clock.tick(6000); assert.equal(h.mutations.length, 1);
  assert.equal(h.editor.getSnapshot().draft.roles[0].name, 'refused');
  // A no-op edit is not an edit: it must not requeue anything.
  assert.equal(rename(h, 'refused'), false); await h.clock.tick(6000); assert.equal(h.mutations.length, 1);
  h.mutate = async row => { h.ack(row); return { ok: true }; };
  rename(h, 'retained latest'); await h.clock.tick(600);
  assert.equal(h.mutations.length, 2); assert.equal(h.mutations[1].ops[0].value.configs[0].roles[0].name, 'retained latest');
  assert.equal(h.editor.getSnapshot().saved, true); assert.equal(h.editor.getSnapshot().error, '');
});

test('transport exceptions keep an unknown-write fence, read once in the background and never resend', async t => {
  const h = harness(t); h.mutate = async () => { throw Error('lost acknowledgment'); };
  rename(h, 'uncertain'); await h.clock.tick(600);
  const state = h.editor.getSnapshot();
  assert.equal(state.receiptUnverified, true); assert.equal(state.error, 'lost acknowledgment');
  assert.equal(h.loads, 1); // exactly one background read when the save completes
  assert.equal(button(h, 'retry'), undefined); assert.equal(button(h, 'refresh'), undefined); assert.equal(button(h, 'cancel'), undefined);
  assert.equal(rename(h, 'must not edit'), false); assert.equal(await h.editor.save(), false);
  h.change({}); await h.clock.tick(6000); assert.equal(h.mutations.length, 1);
  // A later host notification carrying the written document verifies the receipt without a new write.
  h.ack(h.mutations[0]); await flush();
  assert.equal(h.editor.getSnapshot().receiptUnverified, false); assert.equal(h.editor.getSnapshot().saved, true);
  assert.equal(h.mutations.length, 1); assert.equal(h.loads, 1);
});

test('accepted but unverified writes block repeat mutations until a later host notification verifies them', async t => {
  const h = harness(t); h.mutate = async () => ({ ok: true }); rename(h, 'pending verification');
  await h.clock.tick(600);
  const state = h.editor.getSnapshot();
  assert.equal(state.receiptUnverified, true); assert.equal(state.error, translate('verifyFailed'));
  assert.equal(h.loads, 1);
  assert.equal(button(h, 'refresh'), undefined); assert.equal(button(h, 'retry'), undefined); assert.equal(button(h, 'cancel'), undefined);
  assert.equal(await h.editor.save(), false); await h.clock.tick(6000); assert.equal(h.mutations.length, 1);
  h.ack(h.mutations[0]); await flush();
  assert.equal(h.editor.getSnapshot().saved, true); assert.equal(h.editor.getSnapshot().receiptUnverified, false);
  assert.equal(h.mutations.length, 1); assert.equal(h.loads, 1);
});

test('CAS conflicts adopt the latest host document, discard the input and never resend', async t => {
  for (const server of [false, true]) {
    const h = harness(t); rename(h, 'conflicting draft');
    if (server) h.mutate = async () => ({ ok: false, error: { code: 'settings/conflict', message: 'revision changed' } });
    else h.change({ revision: 8 });
    await h.clock.tick(600);
    const state = h.editor.getSnapshot();
    assert.equal(state.error, translate('conflict'));
    assert.equal(state.dirty, false); assert.equal(state.conflicted, false); assert.equal(state.autosavePaused, false);
    assert.equal(state.draft.roles[0].name, 'Fast'); // the host document, not the discarded input
    assert.equal(h.mutations.length, server ? 1 : 0);
    await h.clock.tick(6000); assert.equal(h.mutations.length, server ? 1 : 0); // never resent
    assert.equal(button(h, 'cancel'), undefined); assert.equal(button(h, 'retry'), undefined);
    // The page is usable again: a later edit saves normally.
    h.mutate = async row => { h.ack(row); return { ok: true }; };
    rename(h, 'after conflict'); await h.clock.tick(600);
    assert.equal(h.mutations.length, server ? 2 : 1);
    assert.equal(h.mutations.at(-1).ops[0].value.configs[0].roles[0].name, 'after conflict');
    assert.equal(h.editor.getSnapshot().saved, true); assert.equal(h.editor.getSnapshot().error, '');
  }
});

test('a conflict without a newer host document keeps the fence until one arrives', async t => {
  const h = harness(t); h.frozen = true; // every read returns the same stale ready view
  h.mutate = async () => ({ ok: false, error: { code: 'settings/conflict', message: 'revision changed' } });
  rename(h, 'blocked'); await h.clock.tick(600);
  const state = h.editor.getSnapshot();
  assert.equal(state.conflicted, true); assert.equal(state.dirty, true); assert.equal(state.receiptUnverified, false);
  assert.equal(state.draft.roles[0].name, 'blocked');
  assert.equal(h.loads, 1);
  assert.equal(rename(h, 'still blocked'), false); await h.clock.tick(6000); assert.equal(h.mutations.length, 1);
  // The host finally publishes a newer revision: the fence opens and the host document wins.
  h.change({ revision: 8 }); await flush();
  const latest = h.editor.getSnapshot();
  assert.equal(latest.conflicted, false); assert.equal(latest.dirty, false);
  assert.equal(latest.error, translate('conflict')); assert.equal(latest.draft.roles[0].name, 'Fast');
  assert.equal(h.mutations.length, 1);
});

test('host restrictions arriving during debounce cancel writes, including silent read-only changes', async t => {
  for (const patch of [
    { writable: false }, { status: 'unavailable' },
    { user: { ui: { schemaVersion: 1, models: [] } } },
    { user: { ui: { schemaVersion: 0 } } },
    { user: { ui: { ...storedUI(), unexpected: [] } } },
    { user: { policy: {} } },
    { user: Object.assign({ ui: copy(storedUI()) }, { policy: undefined }) },
    { user: { ui: null } }
  ]) {
    const h = harness(t); rename(h, 'retained'); h.change(patch); await h.clock.tick(6000);
    assert.equal(h.mutations.length, 0); assert.equal(h.clock.pending.size, 0);
    assert.equal(h.editor.getSnapshot().draft.roles[0].name, 'retained');
  }
  const h = harness(t); rename(h, 'silent change'); h.change({ writable: false }, false);
  await h.clock.tick(600); assert.equal(h.mutations.length, 0);
});

test('restoring write access without a new edit does not advertise or retry a cancelled autosave', async t => {
  for (const patch of [{ writable: false }, { status: 'unavailable' }]) {
    const h = harness(t); rename(h, 'retained');
    assert.equal(h.editor.getSnapshot().autosaveQueued, true);
    h.change(patch); h.change({ status:'ready', writable:true });
    const state = h.editor.getSnapshot();
    assert.equal(state.autosaveQueued, false); assert.equal(state.dirty, true);
    await h.clock.tick(1000); assert.equal(h.mutations.length, 0);
    rename(h, 'user resumed'); assert.equal(h.editor.getSnapshot().autosaveQueued, true);
    await h.clock.tick(600); assert.equal(h.mutations.length, 1);
  }
});

test('reload, failed reload, reset and dispose cancel timers and fence captured callbacks', async t => {
  for (const action of ['reload', 'failed reload', 'reset', 'dispose']) {
    const h = harness(t); rename(h, 'queued'); const stale = h.clock.latest();
    if (action === 'failed reload') { h.load = async () => { throw Error('refresh failed'); }; await h.editor.reload(); }
    else if (action === 'reload') await h.editor.reload();
    else if (action === 'reset') h.editor.resetConnection();
    else h.editor.dispose();
    stale(); await h.clock.tick(6000); assert.equal(h.mutations.length, 0, action);
    assert.equal(h.clock.pending.size, 0, action);
  }
});

test('superseded timer callbacks and an explicit save cannot duplicate a write', async t => {
  const h = harness(t); rename(h, 'old'); const stale = h.clock.latest(); rename(h, 'new');
  stale(); await flush(); assert.equal(h.mutations.length, 0);
  const current = h.clock.latest(); assert.equal(await h.editor.save(), true);
  current(); await h.clock.tick(6000); assert.equal(h.mutations.length, 1);
  assert.equal(h.mutations[0].ops[0].value.configs[0].roles[0].name, 'new');
});

test('editing remains blocked throughout mutation and mirror verification', async t => {
  const h = harness(t), gate = deferred(); h.load = () => gate.promise;
  openEditor(h);
  const staleInput = nameInput(h);
  rename(h, 'writing'); await h.clock.tick(600);
  assert.equal(h.editor.getSnapshot().saving, true); assert.equal(h.editor.getSnapshot().autosavePaused, true);
  assert.equal(rename(h, 'blocked'), false); staleInput.props.onChange({ target: { value: 'stale callback' } });
  assert.equal(h.editor.getSnapshot().draft.roles[0].name, 'writing');
  const inputs = page(h).filter(node => node?.type === 'input');
  assert.ok(inputs.length > 0 && inputs.every(node => node.props.disabled || node.props.readOnly));
  await h.clock.tick(6000); assert.equal(h.mutations.length, 1); gate.resolve(); await flush();
  assert.equal(h.editor.getSnapshot().saved, true); assert.equal(h.editor.editable(), true);
});

test('a connection reset reloads by itself and a late write of the old connection can never land', async t => {
  for (const stale of [false, true]) {
    const h = harness(t), gate = deferred(); h.mutate = () => gate.promise; h.frozen = stale;
    rename(h, 'old profile'); await h.clock.tick(600);
    assert.equal(h.editor.getSnapshot().saving, true);
    h.editor.resetConnection(); await flush();
    assert.equal(h.loads, 1, 'reset reads once by itself');
    const state = h.editor.getSnapshot();
    if (stale) {
      // A native mirror that still holds the old ready view must not unlock anything.
      assert.equal(state.connectionReset, true); assert.equal(state.receiptUnverified, true);
      assert.equal(state.error, translate('connectionReset'));
      assert.equal(state.draft.roles[0].name, 'old profile');
    } else {
      assert.equal(state.connectionReset, false); assert.equal(state.dirty, false); assert.equal(state.receiptUnverified, false);
      assert.equal(state.error, translate('connectionChangesNotConfirmed'));
      assert.equal(state.draft.roles[0].name, 'Fast'); // the host document wins
    }
    h.change({ revision: 7, value: { ui: storedUI() }, user: {} });
    gate.resolve({ ok: true }); await flush(); await h.clock.tick(6000);
    assert.equal(h.mutations.length, 1); assert.equal(h.loads, 1);
    assert.equal(h.editor.getSnapshot().saved, false); assert.equal(h.clock.pending.size, 0);
  }
});

test('beforeunload warns only for unfinished work and unregisters on plugin cleanup', async t => {
  const h = harness(t), clock = fakeClock(), handlers = new Map(), effects = [], registrations = [];
  let localDefinition, removed = 0, cleaned = false;
  const localWindow = {
    __ModuleLoader__: { load: entry => { localDefinition = entry; } },
    addEventListener(name, fn) { handlers.set(name, fn); },
    removeEventListener(name, fn) { assert.equal(handlers.get(name), fn); handlers.delete(name); removed++; }
  };
  vm.runInNewContext(source, { window: localWindow, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const localPlugin = localDefinition.factory(() => React);
  const cleanup = () => { if (!cleaned) { cleaned = true; for (const off of effects.reverse()) off?.(); } };
  t.after(cleanup);
  localPlugin.apply({ ...h.ctx,
    locale: { bind: () => translate, register: () => () => {} },
    slots: { inject: (_name, fn) => fn(), register: (_meta, component) => { registrations.push(component); return () => {}; } },
    on: () => {}, effect: fn => { const off = fn(); effects.push(off); return off; }
  });
  const editor = registrations[0]({ view: 'page' }).props.editor;
  const warned = () => { const event = { prevented: false, preventDefault() { this.prevented = true; } }; handlers.get('beforeunload')(event); return event; };
  assert.equal(warned().prevented, false);
  editor.edit(next => { next.roles[0].name = 'pending'; });
  assert.equal(warned().prevented, true); assert.equal(warned().returnValue, '');
  await clock.tick(600); assert.equal(warned().prevented, false);
  const gate = deferred(); h.mutate = async row => { await gate.promise; h.ack(row); return { ok: true }; };
  editor.edit(next => { next.roles[0].name = 'writing'; }); await clock.tick(600);
  assert.equal(editor.getSnapshot().saving, true); assert.equal(warned().prevented, true);
  gate.resolve(); await flush(); assert.equal(warned().prevented, false);
  h.mutate = async () => { throw Error('unknown write'); };
  editor.edit(next => { next.roles[0].name = 'unknown'; }); await clock.tick(600);
  assert.equal(editor.getSnapshot().receiptUnverified, true); assert.equal(warned().prevented, true);
  cleanup(); assert.equal(handlers.size, 0); assert.equal(removed, 1); assert.equal(clock.pending.size, 0);
});

test('saved-but-overridden stays paused and no page offers a manual save, retry, refresh or discard button', async t => {
  const h = harness(t);
  const status = page(h).find(node => node?.props?.['data-autosave']);
  // Styling moved from inline style objects to the .dr-* sheet rendered with the page.
  const sheet = page(h).find(node => node?.type === 'style').props.children[0];
  const statusRules = sheet.split('\n').filter(line => /^\.dr-status[^{]*\{/.test(line));
  assert.equal(status.props.style, undefined); // no inline overlay styling
  assert.equal(status.props.className, 'dr-status is-quiet');
  assert.ok(statusRules.length > 0 && statusRules.every(line => !/position\s*:/.test(line))); // status must not cover inputs on small screens
  assert.ok(flatten(status).some(node => node?.props?.role === 'status' && node.props['aria-live'] === 'polite'));
  // Pure autosave: nothing on any page may commit, retry, refresh or discard by hand.
  const views = [() => h.ui.go('main'), () => h.ui.go('presets'), () => h.ui.go('advanced'),
    () => h.ui.go('usage'), () => h.ui.go('capabilities'), () => { h.ui.go('main'); openEditor(h); }];
  for (const open of views) {
    open();
    for (const key of ['save', 'add', 'retry', 'refresh', 'cancel']) {
      assert.equal(button(h, key), undefined, key + ' must not be offered');
    }
  }
  h.ui.go('main');
  const statusButtons = flatten(page(h).find(node => node?.props?.['data-autosave'])).filter(node => node?.type === 'button');
  assert.deepEqual(statusButtons, []);
  h.mutate = async row => { const ui = copy(row.ops[0].value); ui.configs[0].defaultModel.effort = 'higher-layer'; h.ack(row, { ui }); return { ok: true }; };
  rename(h, 'overridden'); await h.clock.tick(600);
  assert.equal(h.editor.getSnapshot().savedButNotLive, true); assert.equal(h.editor.getSnapshot().autosavePaused, true);
  assert.ok(page(h).includes(translate('savedButNotLive'))); assert.equal(button(h, 'retry'), undefined);
  h.change({}); await h.clock.tick(6000); assert.equal(h.mutations.length, 1); // nothing requeues by itself
  assert.equal(rename(h, 'blocked under override'), false); // do not overwrite a different raw/effective collection
  h.change({ revision: 9, value: copy(h.current().user) });
  await h.clock.tick(6000); assert.equal(h.mutations.length, 1); // lifting the override is not an edit
  h.mutate = async row => { h.ack(row); return { ok: true }; };
  rename(h, 'further draft'); await h.clock.tick(600);
  assert.equal(h.mutations.length, 2); // only a real edit queues the next attempt
  assert.equal(h.editor.getSnapshot().saved, true);
});
