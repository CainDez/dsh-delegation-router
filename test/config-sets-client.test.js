import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { compilePluginConfig, normalizeConfigSets } from '../src/config.js';
import { singlePool, target } from './pool-fixture.js';
import { LiveRouter } from '../src/live-router.js';
import { MemoryJournal } from './memory-journal.js';

let definition;
const React = { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), useState: value => [value, () => {}], useSyncExternalStore: (_subscribe, snapshot) => snapshot(), useRef: value => ({ current: value }), useEffect() {} };
vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), { AbortController, window: { __ModuleLoader__: { load: value => { definition = value; } } } });
const plugin = definition.factory(() => React);
const copy = value => JSON.parse(JSON.stringify(value));
const t = key => plugin.dictionaries.en[key] ?? key;
const policy = (model = 'one') => ({ enabled: true, limits: copy(plugin.emptyDraft().limits),
  pool: { targets: [target(model), target('extra', 'high')], preference: 'balanced', instruction: model },
  capabilities: [{ provider: 'p', model: 'one', description: 'Global description' }] });
const preset = (id, name, model) => ({ id, name, pool: policy(model).pool });
const collection = () => ({ schemaVersion: 8, enabled: true, limits: copy(plugin.emptyDraft().limits), activeConfigId: 'a', configs: [
  preset('a', 'My own name'), preset('b', '另一套任意名称', 'two')
], capabilities: policy().capabilities });
function harness(context, ui = collection()) {
  let snapshot = { status: 'ready', writable: true, revision: 1, user: { ui: copy(ui), auditFile: 'D:/keep.jsonl' }, value: { ui: copy(ui), auditFile: 'D:/keep.jsonl' } };
  const listeners = new Set(), timers = new Map(); let tick = 0;
  const h = { mutations: [], timers, snapshot: () => snapshot, change: (patch, notify = true) => { snapshot = { ...snapshot, ...patch }; if (notify) for (const fn of listeners) fn(); } };
  // The native mirror keeps the view it currently holds; a read only proves a newer
  // document when that view object really changes, so stale-ready mirrors are modelled.
  h.loads = 0; h.mirror = { status: 'ready', view: 'view-0' }; h.frozen = false;
  h.mutate = async (_ns, ops, revision) => { const user = { ...snapshot.user, ui: copy(ops[0].value) }; h.change({ revision: revision + 1, value: copy(user), user }); return { ok: true }; };
  const form = { getSnapshot: () => snapshot, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); } };
  h.ctx = { configForms: { get: () => form, describe: () => ({
      async load() { h.loads++; if (!h.frozen) h.mirror = { status: 'ready', view: 'view-' + h.loads }; },
      getSnapshot: () => h.mirror }) }, remote: { settings: { async mutate(ns, ops, revision) { h.mutations.push(copy({ ns, ops, revision })); return h.mutate(ns, ops, revision); } } } };
  h.editor = new plugin.RouterEditor(h.ctx, t, { setTimeout(fn) { timers.set(++tick, fn); return tick; }, clearTimeout(id) { timers.delete(id); } });
  context.after(() => h.editor.dispose());
  return h;
}
function flatten(node) {
  if (node == null || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node !== 'object') return [node];
  if (typeof node.type === 'function') return flatten(node.type(node.props));
  return [node, ...flatten(node.props?.children)];
}
// RouterView keeps the open page between renders, allowing inspection of captured callbacks.
const mount = (h, ui, props = {}) => flatten(plugin.RouterSettings({ editor: h.editor, ui, t, ...props }));
const viewOf = (h, ui, view, props) => { ui.go(view); return mount(h, ui, props); };
const pageOf = (nodes, view) => nodes.find(node => node?.props?.['data-router-view'] === view);
const findButton = (nodes, key, translate = t) => nodes.find(node => node?.type === 'button' && node.props.children.includes(translate(key)));
const fieldOf = (nodes, type, label) => nodes.find(node => node?.type === type && node.props['aria-label'] === label);
const targetRow = (nodes, { provider, model, effort }) => flatten(nodes.find(node => node?.props?.['data-pool-target'] === JSON.stringify([provider, model, effort])));
const catalogModels = () => ({ status: 'ready', groups: [{ id: 'p', name: 'P', models: [
  { id: 'one' }, { id: 'two' }, { id: 'extra', reasoning: { efforts: [{ id: 'high' }], defaultEffort: 'high' } }, { id: 'new' }
] }], failures: [] });
const presetRow = (nodes, id) => flatten(nodes.find(node => node?.props?.['data-preset-row'] === id));
// Rendered handlers commit without returning their promise; wait for the editor to settle.
const settle = async editor => { for (let i = 0; i < 200; i++) { const state = editor.getSnapshot(); if (!state.saving && !state.reloading) return; await Promise.resolve(); } throw Error('editor did not settle'); };

test('opening and renaming a preset preserves all sibling data', async context => {
  const h = harness(context);
  assert.equal(h.editor.getSnapshot().draft.pool.targets[0].model, 'one');
  assert.equal(h.editor.getSnapshot().configSet.configs.length, 2);
  assert.equal(h.mutations.length, 0); assert.equal(h.timers.size, 0);
  assert.equal(await h.editor.renameConfig('Renamed'), true);
  const saved = h.snapshot().user.ui;
  assert.equal(saved.schemaVersion, 8);
  assert.deepEqual(Object.keys(saved.configs[0]).sort(), ['id', 'name', 'pool']);
  assert.deepEqual(saved.configs[1], collection().configs[1]);
  assert.equal(saved.configs[1].pool.instruction, 'two');
  assert.deepEqual(saved.capabilities, collection().capabilities);
  assert.equal(h.snapshot().value.auditFile, 'D:/keep.jsonl');
});

test('copy keeps pools independent; creating an empty active pool requires routing to be off', async context => {
  const h = harness(context, singlePool(policy()));
  assert.equal(await h.editor.createConfig('  Anything 用户定义  ', true), true);
  const saved = h.snapshot().user.ui;
  assert.equal(saved.activeConfigId, 'pool-2'); assert.equal(saved.enabled, true);
  assert.deepEqual(saved.configs[1], { id: 'pool-2', name: 'Anything 用户定义', pool: policy().pool });
  h.editor.edit(next => { next.pool.preference = 'quality'; next.pool.targets[0].model = 'changed'; next.limits.maxActivePerModel = 4; });
  assert.equal(await h.editor.save(), true);
  const updated = h.snapshot().user.ui;
  assert.deepEqual(updated.configs[0].pool, policy().pool);
  assert.deepEqual(updated.configs[1].pool, { ...policy().pool, preference: 'quality', targets: [target('changed'), target('extra', 'high')] });
  assert.equal(updated.limits.maxActivePerModel, 4);
  assert.equal(await h.editor.switchConfig('pool-1'), true);
  assert.deepEqual(copy(h.editor.getSnapshot().draft.pool), policy().pool);
  assert.equal(await h.editor.createConfig('Empty pool'), false); assert.equal(h.mutations.length, 3);
  h.editor.edit(next => { next.enabled = false; }); assert.equal(await h.editor.save(), true);
  assert.equal(await h.editor.createConfig('Empty pool'), true);
  const final = h.snapshot().user.ui;
  assert.equal(final.configs.length, 3); assert.equal(final.enabled, false);
  assert.equal(final.activeConfigId, 'pool-3');
  assert.deepEqual(final.configs[2], { id: 'pool-3', name: 'Empty pool', pool: { targets: [], preference: 'balanced' } });
  assert.deepEqual(final.capabilities, policy().capabilities); assert.equal(final.limits.maxActivePerModel, 4);
  assert.equal(h.timers.size, 0); normalizeConfigSets(final);
});

test('switch persists one CAS transaction and edits affect only the selected configuration', async context => {
  const h = harness(context);
  assert.equal(await h.editor.switchConfig('b'), true);
  assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].revision, 1);
  assert.equal(h.mutations[0].ops.length, 1); assert.deepEqual(h.mutations[0].ops[0].path, ['ui']);
  assert.equal(h.editor.getSnapshot().draft.pool.instruction, 'two');
  h.editor.edit(next => { next.pool.instruction = 'Changed instruction'; });
  await h.editor.save();
  assert.equal(h.snapshot().user.ui.configs[0].pool.instruction, 'one');
  assert.equal(h.snapshot().user.ui.configs[1].pool.instruction, 'Changed instruction');
  assert.equal(await h.editor.switchConfig('a'), true);
  assert.deepEqual(compilePluginConfig({ ui: h.snapshot().user.ui }).policy.pool.targets[0], { ...target('one'), enabled: true });
  assert.equal(h.snapshot().value.auditFile, 'D:/keep.jsonl');
});

test('rename preserves id and all policies; delete requires confirmation, never deletes active or last', async context => {
  const h = harness(context); const routes = ({ name, ...rest }) => rest; const before = h.snapshot().user.ui.configs.map(routes);
  assert.equal(await h.editor.renameConfig('Free-form 设计 & work'), true);
  assert.equal(h.snapshot().user.ui.activeConfigId, 'a');
  assert.deepEqual(h.snapshot().user.ui.configs.map(routes), before);
  assert.equal(await h.editor.deleteConfig('b'), false);
  assert.equal(await h.editor.deleteConfig('a', true), false);
  assert.equal(await h.editor.deleteConfig('missing', true), false);
  assert.equal(await h.editor.deleteConfig('b', true), true);
  assert.equal(h.snapshot().user.ui.configs.length, 1);
  assert.equal(await h.editor.deleteConfig('a', true), false);
  assert.equal(h.mutations.length, 2);
});

test('name validation, case-insensitive duplicates and 32 configuration cap match backend', async context => {
  const h = harness(context);
  for (const name of ['', '   ', 'x'.repeat(121), 'bad\nname', ' MY OWN NAME ']) {
    assert.equal(await h.editor.createConfig(name, true), false);
  }
  assert.equal(await h.editor.renameConfig('另一套任意名称'), false);
  assert.equal(h.mutations.length, 0);
  const ui = collection(); ui.configs = Array.from({ length: 32 }, (_, index) => preset('c' + index, 'Name ' + index)); ui.activeConfigId = 'c0';
  const full = harness(context, ui);
  assert.equal(await full.editor.createConfig('33rd', true), false);
  assert.equal(full.mutations.length, 0);
  assert.equal(await full.editor.renameConfig('Rename at cap'), true);
});

test('dirty, composing, readonly and reset fence every management action', async context => {
  for (const block of [h => h.editor.edit(next => { next.pool.instruction = ' '; }), h => h.editor.setComposing(true), h => h.change({ writable: false }),
    // A native mirror that still holds the old ready view must not unlock a reset.
    async h => { h.frozen = true; await h.editor.resetConnection(); }]) {
    const h = harness(context); await block(h); const before = copy(h.editor.getSnapshot().draft);
    assert.equal(await h.editor.switchConfig('b'), false);
    assert.equal(await h.editor.createConfig('New', true), false);
    assert.equal(await h.editor.renameConfig('Rename'), false);
    assert.equal(await h.editor.deleteConfig('b', true), false);
    assert.deepEqual(copy(h.editor.getSnapshot().draft), before);
    assert.equal(h.mutations.length, 0);
  }
});

test('a connection reset ends by itself once a fresh mirror arrives, and management resumes', async context => {
  const h = harness(context);
  h.editor.edit(next => { next.pool.instruction = 'Unsaved before reset'; });
  await h.editor.resetConnection();
  const state = h.editor.getSnapshot();
  assert.equal(h.loads, 1); assert.equal(state.connectionReset, false); assert.equal(state.dirty, false);
  assert.equal(state.error, t('connectionChangesNotConfirmed'));
  assert.equal(state.draft.pool.instruction, 'one'); // the host document wins
  assert.equal(state.canManageConfigs, true);
  assert.equal(await h.editor.switchConfig('b'), true);
  assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'b');
  assert.equal(h.mutations.length, 1);
});

test('an explicit switch refusal keeps the current preset, leaves no dirty draft and never retries', async context => {
  const h = harness(context);
  h.mutate = async () => ({ ok: false, error: { code: 'settings/rejected', message: 'CONFIG_BUSY' } });
  assert.equal(await h.editor.switchConfig('b'), false);
  const state = h.editor.getSnapshot();
  assert.equal(state.dirty, false); assert.equal(state.receiptUnverified, false); assert.equal(state.conflicted, false);
  assert.equal(state.error, t('switchBusy'));
  assert.equal(state.configSet.activeConfigId, 'a'); // never optimistically moved
  assert.equal(h.snapshot().value.ui.activeConfigId, 'a');
  assert.equal(state.canManageConfigs, true); // an explicit refusal leaves no fence behind
  assert.equal(h.mutations.length, 1); assert.equal(h.timers.size, 0);
  // Nothing resends the refused write; a later explicit action still works.
  h.change({}); await settle(h.editor);
  assert.equal(h.mutations.length, 1);
  h.mutate = async (_ns, ops, revision) => { const user = { ...h.snapshot().user, ui: copy(ops[0].value) }; h.change({ revision: revision + 1, value: copy(user), user }); return { ok: true }; };
  assert.equal(await h.editor.switchConfig('b'), true);
  assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'b');
  assert.equal(h.mutations.length, 2);
});

test('unknown write and effective override retain full-collection acknowledgement fences', async context => {
  const h = harness(context);
  h.mutate = async () => { throw Error('transport reset'); };
  assert.equal(await h.editor.switchConfig('b'), false);
  assert.equal(h.editor.getSnapshot().receiptUnverified, true);
  assert.equal(await h.editor.createConfig('No retry', true), false); assert.equal(h.mutations.length, 1);
  const overridden = harness(context);
  overridden.mutate = async (_ns, ops, revision) => { overridden.change({ revision: revision + 1, user: { ui: copy(ops[0].value) } }); return { ok: true }; };
  assert.equal(await overridden.editor.switchConfig('b'), false);
  assert.equal(overridden.editor.getSnapshot().savedButNotLive, true);
  assert.equal(overridden.editor.getSnapshot().canManageConfigs, false);
});

test('malformed inactive policy or collection stays readonly and cannot overwrite source', async context => {
  for (const change of [ui => { ui.activeConfigId = 'missing'; }, ui => { ui.configs[1].pool.targets[0].model = ''; }, ui => { ui.configs[1].name = 'MY OWN NAME'; }, ui => { ui.configs[0].extra = true; }, ui => { ui.configs = []; }, ui => { ui.configs[1].policy = { schemaVersion: 4 }; }]) {
    const ui = collection(); change(ui); const h = harness(context, ui);
    assert.equal(h.editor.getSnapshot().invalidSource, true);
    assert.equal(await h.editor.renameConfig('Must not overwrite'), false);
    assert.equal(h.mutations.length, 0);
  }
});

test('silent host updates fence stale rename/copy actions instead of retargeting another current set', async context => {
  const actions = {
    rename: h => h.editor.renameConfig('Stale name'), copy: h => h.editor.createConfig('Stale copy', true),
    switch: h => h.editor.switchConfig('b'), delete: h => h.editor.deleteConfig('b', true)
  };
  for (const [operation, act] of Object.entries(actions)) {
    const h = harness(context); const ui = collection(); ui.activeConfigId = 'b';
    h.change({ revision: 2, user: { ui }, value: { ui } }, false);
    assert.equal(await act(h), false, operation); assert.equal(h.mutations.length, 0, operation);
    assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'b', operation);
  }
});

test('active-policy equality alone cannot acknowledge omitted or altered inactive configurations', async context => {
  for (const omit of [false, true]) {
    const h = harness(context);
    h.mutate = async (_ns, ops, revision) => {
      const actual = copy(ops[0].value);
      if (omit) actual.configs.pop(); else actual.configs[1].pool.instruction = 'Unexpected inactive change';
      h.change({ revision: revision + 1, user: { ui: actual }, value: { ui: actual } }); return { ok: true };
    };
    assert.equal(await h.editor.renameConfig('Rename'), false);
    assert.equal(h.editor.getSnapshot().receiptUnverified, true);
    assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 1);
  }
});

test('normalized effective v8 defaults acknowledge only the matching full raw write', async context => {
  const ui = collection(); delete ui.limits; delete ui.capabilities;
  const h = harness(context, ui);
  h.mutate = async (_ns, ops, revision) => {
    const raw = copy(ops[0].value), effective = copy(raw);
    effective.enabled ??= false; effective.limits = { ...copy(plugin.emptyDraft().limits), ...effective.limits };
    effective.capabilities ??= [];
    for (const { pool } of effective.configs) {
      pool.experience ??= false; pool.retentionDays ??= 90;
      for (const row of pool.targets) row.enabled ??= true;
    }
    h.change({ revision: revision + 1, user: { ui: raw }, value: { ui: effective } }); return { ok: true };
  };
  assert.equal(await h.editor.renameConfig('Still active'), true);
  assert.equal(h.editor.getSnapshot().saved, true);
});

test('receipt comparison detects an unexpectedly cleared global description', async context => {
  const ui = collection();
  const h = harness(context, ui);
  h.mutate = async (_ns, ops, revision) => {
    const raw = copy(ops[0].value), effective = copy(raw);
    effective.capabilities[0].description = '';
    h.change({ revision: revision + 1, user: { ui: raw }, value: { ui: effective } }); return { ok: true };
  };
  assert.equal(await h.editor.renameConfig('Renamed'), false);
  assert.equal(h.editor.getSnapshot().savedButNotLive, true);
  assert.equal(h.editor.getSnapshot().canManageConfigs, false);
});

test('switch save holds the fence throughout mutation, never moves the selection optimistically and blocks duplicate actions', async context => {
  const h = harness(context); let resolve;
  h.mutate = () => new Promise(done => { resolve = done; });
  const save = h.editor.switchConfig('b');
  const pending = h.editor.getSnapshot();
  assert.equal(pending.saving, true);
  assert.equal(pending.configSet.activeConfigId, 'a'); // only the confirmed collection counts
  assert.equal(pending.dirty, false); assert.equal(h.snapshot().value.ui.activeConfigId, 'a');
  assert.equal(await h.editor.createConfig('No duplicate', true), false);
  assert.equal(await h.editor.switchConfig('a'), false);
  assert.equal(await h.editor.deleteConfig('a', true), false);
  assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'a');
  const raw = copy(h.mutations[0].ops[0].value);
  h.change({ revision: 2, user: { ui: raw }, value: { ui: raw } }); resolve({ ok: true });
  assert.equal(await save, true); assert.equal(h.mutations.length, 1);
  assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'b');
});

test('old pool fields, IME, catalog, capability, remove and add callbacks cannot cross sets or ABA', async context => {
  const cases = [
    ['main', nodes => fieldOf(nodes, 'input', t('poolInstruction')).props.onChange({ target: { value: 'Late A instruction' } })],
    ['main', nodes => fieldOf(nodes, 'button', t('enabled')).props.onClick()],
    ['advanced', nodes => fieldOf(nodes, 'input', t('maxActivePerModel')).props.onChange({ target: { value: '100' } })],
    ['main', nodes => fieldOf(nodes, 'select', t('chooseModel')).props.onChange({ target: { value: plugin.modelKey(target('two')) } })],
    ['main', nodes => fieldOf(nodes, 'select', t('effort')).props.onChange({ target: { value: plugin.effortKey('high') } })],
    ['main', nodes => fieldOf(nodes, 'input', t('poolInstruction')).props.onCompositionStart()],
    ['main', nodes => findButton(targetRow(nodes, target('extra', 'high')), 'poolRemove').props.onClick()],
    ['main', nodes => findButton(nodes, 'poolAdd').props.onClick()],
    ['capabilities', nodes => fieldOf(nodes, 'textarea', t('description') + ' · p / one').props.onChange({ target: { value: 'Late shared note' } })]
  ];
  for (const aba of [false, true]) for (const [page, invoke] of cases) {
    const ui = collection(); ui.configs[1] = preset('b', 'Other');
    const h = harness(context, ui), catalog = new plugin.ModelCatalog(h.ctx); context.after(() => catalog.dispose());
    const data = catalogModels(); data.groups[0].models[3].reasoning = { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'low' }; catalog.publish(data);
    const view = new plugin.RouterView();
    const main = mount(h, view, { catalog });
    fieldOf(main, 'select', t('chooseModel')).props.onChange({ target: { value: plugin.modelKey(target('new')) } });
    const staged = mount(h, view, { catalog });
    assert.equal(findButton(staged, 'poolAdd').props.disabled, false);
    const old = page === 'main' ? staged : viewOf(h, view, page, { catalog });
    const captured = view.getSnapshot();
    assert.equal(await h.editor.switchConfig('b'), true); if (aba) assert.equal(await h.editor.switchConfig('a'), true);
    const before = copy(h.editor.getSnapshot().draft); invoke(old);
    assert.equal(view.getSnapshot(), captured); assert.deepEqual(copy(h.editor.getSnapshot().draft), before);
    assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.editor.composing, false); assert.equal(h.timers.size, 0);
    h.editor.setComposing(true);
    fieldOf(staged, 'input', t('poolInstruction')).props.onCompositionEnd();
    assert.equal(h.editor.composing, true);
  }
});

test('old rendered management actions cannot rename, copy, delete or switch a new current configuration', async context => {
  // A third preset keeps the stale switch and delete targets distinct from the new current one.
  const ui = collection();
  ui.configs.push(preset('c', 'Third preset'));
  const h = harness(context, ui);
  const view = new plugin.RouterView();
  const plain = viewOf(h, view, 'presets');
  findButton(presetRow(plain, 'c'), 'deleteConfig').props.onClick();
  view.update({ newName: 'New custom name', renameId: 'a', renameName: 'New custom name' });
  const armed = mount(h, view);
  for (const key of ['poolCreate', 'copyConfig']) assert.equal(findButton(armed, key).props.disabled, false);
  // Renaming is debounced input, never a commit button.
  assert.equal(findButton(presetRow(armed, 'a'), 'save'), undefined);
  const renameInput = presetRow(armed, 'a').find(node => node?.type === 'input');
  assert.equal(renameInput.props.disabled, false);
  assert.equal(findButton(presetRow(armed, 'c'), 'confirmDeleteConfig').props.disabled, false);
  assert.equal(findButton(presetRow(plain, 'c'), 'switchConfig').props.disabled, false);
  await h.editor.switchConfig('b');
  for (const key of ['poolCreate', 'copyConfig']) await findButton(armed, key).props.onClick();
  renameInput.props.onChange({ target: { value: 'Late rename' } });
  await findButton(presetRow(armed, 'c'), 'confirmDeleteConfig').props.onClick();
  await findButton(presetRow(plain, 'c'), 'switchConfig').props.onClick();
  assert.equal(h.mutations.length, 1); assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'b');
  assert.equal(h.timers.size, 0); // a stale rename input never queues a write
});

test('leaving a staged pool addition discards it without altering the draft or writing', async context => {
  const h = harness(context), view = new plugin.RouterView(), catalog = new plugin.ModelCatalog(h.ctx);
  context.after(() => catalog.dispose()); catalog.publish(catalogModels());
  const previous = copy(h.editor.getSnapshot().draft);
  const nodes = () => mount(h, view, { catalog });
  fieldOf(nodes(), 'select', t('chooseModel')).props.onChange({ target: { value: plugin.modelKey(target('new')) } });
  const add = findButton(nodes(), 'poolAdd'); assert.equal(add.props.disabled, false);
  assert.deepEqual(copy(h.editor.getSnapshot().draft), previous);
  findButton(nodes(), 'advancedLink').props.onClick();
  nodes().find(row => row?.props?.className === 'dr-back').props.onClick();
  assert.equal(fieldOf(nodes(), 'select', t('chooseModel')).props.value, '');
  assert.equal(findButton(nodes(), 'poolAdd').props.disabled, true); add.props.onClick();
  assert.deepEqual(copy(h.editor.getSnapshot().draft), previous);
  assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.mutations.length, 0); assert.equal(h.timers.size, 0);
});

test('preset rename is debounced input: only the latest name persists, and only for the active preset', async context => {
  const h = harness(context);
  assert.equal(h.editor.getSnapshot().canManageConfigs, true);
  h.editor.scheduleRename('First name', 'a');
  assert.equal(h.editor.getSnapshot().renamePending, true);
  assert.equal(h.timers.size, 1); assert.equal(h.mutations.length, 0);
  // Editing is fenced while a rename is pending.
  assert.equal(h.editor.edit(next => { next.pool.instruction = 'Blocked'; }), false);
  h.editor.scheduleRename('Second name', 'a'); // supersedes the first debounce
  assert.equal(h.timers.size, 1);
  for (const fn of [...h.timers.values()]) fn();
  h.timers.clear(); // the fired debounce is spent; the editor no longer holds its id
  await settle(h.editor);
  assert.equal(h.mutations.length, 1);
  assert.equal(h.snapshot().user.ui.configs[0].name, 'Second name');
  assert.equal(h.editor.getSnapshot().renamePending, false);
  // Inactive presets, duplicates and blank names never queue a write.
  h.editor.scheduleRename('Other preset', 'b');
  h.editor.scheduleRename('另一套任意名称', 'a');
  h.editor.scheduleRename('   ', 'a');
  assert.equal(h.timers.size, 0); assert.equal(h.mutations.length, 1);
});

test('busy switch refusal and CAS conflicts show notices and offer no manual recovery button', async context => {
  const h = harness(context); const realMutate = h.mutate;
  h.mutate = async () => ({ ok: false, error: { code: 'settings/rejected', message: 'CONFIG_BUSY' } });
  assert.equal(await h.editor.switchConfig('b'), false);
  const view = new plugin.RouterView();
  let nodes = mount(h, view);
  assert.ok(nodes.includes(t('switchBusy')));
  for (const key of ['retry', 'refresh', 'cancel', 'save', 'add']) assert.equal(findButton(nodes, key), undefined, key);
  assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'a'); assert.equal(h.editor.getSnapshot().dirty, false);
  // An explicit refusal leaves no fence behind: the next explicit switch still works.
  h.mutate = realMutate;
  assert.equal(await h.editor.switchConfig('b'), true);
  assert.equal(h.snapshot().value.ui.activeConfigId, 'b');
  // A CAS conflict discards the input, shows the notice and still offers no manual recovery.
  h.editor.edit(next => { next.pool.instruction = 'Pending'; }); h.change({ revision: 5 });
  nodes = mount(h, view);
  assert.ok(nodes.includes(t('conflict')));
  assert.equal(h.editor.getSnapshot().conflicted, false); assert.equal(h.editor.getSnapshot().dirty, false);
  assert.equal(h.mutations.length, 2);
  for (const key of ['retry', 'refresh', 'cancel', 'save', 'add']) assert.equal(findButton(nodes, key), undefined, key);
});

test('fresh host restrictions fence same-revision rendered callbacks without blocking recovery', context => {
  for (const patch of [{ writable: false }, { status: 'loading' }, { value: { ui: { schemaVersion: 99 } } }, { user: { ui: { schemaVersion: 99 } } }]) {
    const h = harness(context), view = new plugin.RouterView();
    const old = mount(h, view);
    const token = h.editor.viewToken(); h.change(patch, false);
    fieldOf(old, 'input', t('poolInstruction')).props.onChange({ target: { value: 'Unsafe' } });
    assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.timers.size, 0);
    assert.equal(h.editor.matchesView(token), false); assert.equal(h.editor.matchesView(token, false), true);
  }
});

test('switch/copy/new/rename/delete keep global settings and shared capabilities intact', async context => {
  const h = harness(context), shared = copy(h.snapshot().user.ui);
  const check = () => {
    const saved = h.snapshot().user.ui;
    assert.deepEqual(saved.limits, shared.limits); assert.equal(saved.enabled, shared.enabled); assert.deepEqual(saved.capabilities, shared.capabilities);
    for (const row of saved.configs) assert.deepEqual(Object.keys(row).sort(), ['id', 'name', 'pool']);
  };
  assert.equal(await h.editor.switchConfig('b'), true); check();
  assert.equal(await h.editor.createConfig('Copy', true), true); check();
  assert.equal(await h.editor.createPool('New', policy('new').pool, h.editor.viewToken()), true); check();
  assert.equal(await h.editor.renameConfig('Renamed'), true); check();
  assert.equal(await h.editor.deleteConfig('b', true), true); check();
});

test('removing and adding pool targets preserves preferences, shared notes and sibling targets', async context => {
  const ui = collection(), h = harness(context, ui), view = new plugin.RouterView(), catalog = new plugin.ModelCatalog(h.ctx);
  context.after(() => catalog.dispose()); catalog.publish(catalogModels());
  const nodes = () => mount(h, view, { catalog });
  const oldRemove = findButton(targetRow(nodes(), target('extra', 'high')), 'poolRemove');
  oldRemove.props.onClick();
  const confirmRemove = findButton(nodes(), 'confirmDeleteConfig');
  assert.equal(confirmRemove.props.disabled, false);
  assert.deepEqual(copy(h.editor.getSnapshot().draft.pool.targets), ui.configs[0].pool.targets);
  confirmRemove.props.onClick();
  assert.equal(findButton(targetRow(nodes(), target('one')), 'poolRemove').props.disabled, true);
  assert.equal(await h.editor.save(), true);
  fieldOf(nodes(), 'select', t('chooseModel')).props.onChange({ target: { value: plugin.modelKey(target('new')) } });
  findButton(nodes(), 'poolAdd').props.onClick();
  oldRemove.props.onClick(); confirmRemove.props.onClick(); // stale callbacks cannot remove the replacement
  assert.equal(await h.editor.save(), true);
  const expected = copy(ui); expected.configs[0].pool.targets = [target('one'), target('new')];
  assert.deepEqual(h.snapshot().user.ui, expected);
});

test('pool retains offline targets; online explicit additions preserve other pools and metadata', async context => {
  const ui = collection(), h = harness(context, ui);
  const view = new plugin.RouterView(), catalog = new plugin.ModelCatalog(h.ctx); context.after(() => catalog.dispose());
  const nodes = () => mount(h, view, { catalog });
  assert.ok(pageOf(nodes(), 'main')); assert.ok(targetRow(nodes(), target('one')).length);
  const picker = fieldOf(nodes(), 'select', t('chooseModel'));
  assert.equal(picker.props.disabled, true); assert.equal(picker.props.value, '');
  picker.props.onChange({ target: { value: plugin.modelKey(target('new')) } });
  assert.equal(h.editor.getSnapshot().dirty, false);
  catalog.publish(catalogModels());
  const select = model => fieldOf(nodes(), 'select', t('chooseModel')).props.onChange({ target: { value: plugin.modelKey(target(model)) } });
  select('one'); assert.equal(findButton(nodes(), 'poolAdd').props.disabled, true);
  findButton(nodes(), 'poolAdd').props.onClick();
  assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.timers.size, 0);
  select('new'); const add = findButton(nodes(), 'poolAdd'); add.props.onClick();
  assert.equal(h.timers.size, 1); assert.equal(h.mutations.length, 0);
  assert.equal(await h.editor.save(), true);
  const expected = copy(ui); expected.configs[0].pool.targets.push(target('new'));
  assert.deepEqual(h.snapshot().user.ui, expected);
  assert.equal(await h.editor.switchConfig('b'), true); assert.ok(targetRow(nodes(), target('two')).length);
  add.props.onClick(); assert.equal(h.editor.getSnapshot().dirty, false);
});

test('the preference picker autosaves through the live guard during preparation without changing other settings', async context => {
  const ui = policy(), h = harness(context, singlePool(ui));
  const router = new LiveRouter({readConfig: () => compilePluginConfig(h.snapshot().value), createJournal: () => new MemoryJournal()});
  context.after(() => router.close());
  const runtime = router.ensure(), original = runtime.revision, save = h.mutate;
  router.inFlight++;
  h.mutate = async (ns, ops, revision) => {
    router.validateUpdate(compilePluginConfig({...h.snapshot().value, ui: copy(ops[0].value)}));
    const result = await save(ns, ops, revision);
    router.ensure();
    return result;
  };
  const nodes = mount(h, new plugin.RouterView());
  const picker = fieldOf(nodes, 'select', t('poolPreference'));
  assert.equal(picker.props.disabled, false);
  picker.props.onChange({ target: { value: 'economy' } });
  assert.equal(h.timers.size, 1);
  for (const fn of [...h.timers.values()]) fn();
  await settle(h.editor);
  assert.equal(h.mutations.length, 1); assert.equal(h.editor.getSnapshot().saved, true);
  assert.equal(router.runtime, runtime); assert.notEqual(runtime.revision, original);
  assert.equal(runtime.config.pool.preference, 'economy');
  assert.deepEqual(h.snapshot().user.ui, singlePool({ ...ui, pool: { ...ui.pool, preference: 'economy' } }));
});

test('both languages render generic names, explicit delete controls and no preset scene selector', context => {
  const h = harness(context), view = new plugin.RouterView();
  const deleteNames = [];
  for (const dictionary of [plugin.dictionaries.en, plugin.dictionaries.zh]) {
    const translate = key => dictionary[key] ?? key;
    const nodes = viewOf(h, view, 'main', { t: translate });
    const chips = flatten(nodes.find(row => row?.props?.className === 'dr-chips')).filter(row => row?.type === 'button');
    assert.deepEqual(chips.map(row => row.props.children[0]), ['My own name', '另一套任意名称']);
    assert.deepEqual(chips.map(row => row.props['aria-pressed']), [true, false]);
    assert.ok(chips.every(row => row.props.disabled === false));
    // Presets are chosen by their generic names, never through a scene <select>.
    assert.equal(nodes.some(row => row?.type === 'select' && row.props['aria-label'] === translate('activeConfig')), false);
    const presets = viewOf(h, view, 'presets', { t: translate });
    assert.deepEqual(presets.filter(row => row?.props?.['data-preset-row']).map(row => row.props['data-preset-row']), ['a', 'b']);
    for (const key of ['poolCreate', 'copyConfig', 'renameConfig']) assert.ok(presets.some(row => row?.type === 'button' && row.props.children.includes(dictionary[key])), key);
    const remove = presetRow(presets, 'b').find(row => row?.type === 'button' && row.props.children.includes(dictionary.deleteConfig));
    assert.ok(remove);
    deleteNames.push(remove.props['aria-label'] ?? null);
  }
  // The delete control has to name the preset it deletes in both languages.
  assert.deepEqual(deleteNames, [plugin.dictionaries.en.deleteConfig + ' 另一套任意名称', plugin.dictionaries.zh.deleteConfig + ' 另一套任意名称']);
});
