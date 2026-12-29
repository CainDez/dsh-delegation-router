import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { compilePluginConfig, normalizeConfigSets } from '../src/config.js';
import { role, singlePreset, target } from './direct-fixture.js';

let definition;
const React = { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), useState: value => [value, () => {}], useSyncExternalStore: (_subscribe, snapshot) => snapshot(), useRef: value => ({ current: value }), useEffect() {} };
vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), { AbortController, window: { __ModuleLoader__: { load: value => { definition = value; } } } });
const plugin = definition.factory(() => React);
const copy = value => JSON.parse(JSON.stringify(value));
const t = key => plugin.dictionaries.en[key] ?? key;
const policy = (model = 'one') => ({ enabled: true, limits: copy(plugin.emptyDraft().limits),
  defaultModel: target(model), manualModels: [target('extra', 'high')], roles: [role(model, target(model))],
  capabilities: [{ provider: 'p', model: 'one', description: 'Global description' }] });
const preset = (id, name, model = 'one') => { const { defaultModel, manualModels, roles } = policy(model); return { id, name, defaultModel, manualModels, roles }; };
const collection = () => ({ schemaVersion: 7, enabled: true, limits: copy(plugin.emptyDraft().limits), activeConfigId: 'a', configs: [
  preset('a', 'My own name'), { ...preset('b', '另一套任意名称', 'two'), roles: [{ ...policy('two').roles[0], description: 'B role' }] }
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
const openRole = nodes => nodes.find(node => node?.props?.['data-role-id'] === 'review').props.onClick();
const usageRow = (nodes, { provider, model, effort }) => flatten(nodes.find(node => node?.props?.['data-usage-target'] === JSON.stringify([provider, model, effort])));
const catalogModels = () => ({ status: 'ready', groups: [{ id: 'p', name: 'P', models: [
  { id: 'one' }, { id: 'two' }, { id: 'extra', reasoning: { efforts: [{ id: 'high' }], defaultEffort: 'high' } }, { id: 'new' }
] }], failures: [] });
const presetRow = (nodes, id) => flatten(nodes.find(node => node?.props?.['data-preset-row'] === id));
// Rendered handlers commit without returning their promise; wait for the editor to settle.
const settle = async editor => { for (let i = 0; i < 200; i++) { const state = editor.getSnapshot(); if (!state.saving && !state.reloading) return; await Promise.resolve(); } throw Error('editor did not settle'); };

test('opening and renaming a preset preserves all sibling data', async context => {
  const h = harness(context);
  assert.equal(h.editor.getSnapshot().draft.defaultModel.model, 'one');
  assert.equal(h.editor.getSnapshot().configSet.configs.length, 2);
  assert.equal(h.mutations.length, 0); assert.equal(h.timers.size, 0);
  assert.equal(await h.editor.renameConfig('Renamed'), true);
  const saved = h.snapshot().user.ui;
  assert.equal(saved.schemaVersion, 7);
  assert.equal(Object.hasOwn(saved, 'candidates'), false);
  assert.deepEqual(saved.configs[1], collection().configs[1]);
  assert.equal(saved.configs[1].roles[0].description, 'B role');
  assert.deepEqual(saved.capabilities, collection().capabilities);
  assert.equal(h.snapshot().value.auditFile, 'D:/keep.jsonl');
});

test('new/copy presets preserve enabled state and limits; roles remain independent', async context => {
  const h = harness(context, singlePreset(policy()));
  assert.equal(await h.editor.createConfig('  Anything 用户定义  ', true), true);
  let saved = h.snapshot().user.ui;
  assert.equal(saved.configs[1].name, 'Anything 用户定义');
  assert.equal(Object.hasOwn(saved, 'candidates'), false); assert.equal(saved.enabled, true);
  assert.deepEqual(saved.configs[1].defaultModel, target('one'));
  assert.deepEqual(saved.configs[1].roles, saved.configs[0].roles);
  assert.deepEqual(saved.configs[1].manualModels, saved.configs[0].manualModels);
  h.editor.edit(next => { next.roles[0].description = 'Only copied preset'; next.defaultModel.model = 'changed'; next.manualModels[0].model = 'changed-extra'; next.limits.maxActivePerModel = 4; });
  assert.equal(await h.editor.save(), true);
  assert.equal(h.snapshot().user.ui.configs[0].defaultModel.model, 'one');
  assert.equal(h.snapshot().user.ui.configs[1].defaultModel.model, 'changed');
  assert.equal(h.snapshot().user.ui.configs[1].roles[0].description, 'Only copied preset');
  assert.deepEqual(h.snapshot().user.ui.configs[0].manualModels, policy().manualModels);
  assert.deepEqual(h.snapshot().user.ui.configs[1].manualModels, [target('changed-extra', 'high')]);
  assert.equal(h.snapshot().user.ui.limits.maxActivePerModel, 4);
  assert.equal(await h.editor.switchConfig('config-1'), true);
  assert.equal(h.editor.getSnapshot().draft.defaultModel.model, 'one');
  assert.equal(h.editor.getSnapshot().draft.roles[0].description ?? '', '');
  assert.equal(await h.editor.createConfig('Empty roles'), true);
  saved = h.snapshot().user.ui;
  assert.equal(saved.configs.length, 3);
  assert.equal(saved.enabled, true); assert.equal(saved.configs[0].defaultModel.model, 'one');
  assert.equal(h.editor.getSnapshot().draft.roles, undefined);
  assert.deepEqual(saved.configs[2], { id: saved.activeConfigId, name: 'Empty roles', defaultModel: target('one') });
  assert.deepEqual(saved.capabilities, policy().capabilities);
  assert.equal(saved.limits.maxActivePerModel, 4);
  assert.equal(h.timers.size, 0); normalizeConfigSets(saved);
});

test('switch persists one CAS transaction and edits affect only the selected configuration', async context => {
  const h = harness(context);
  assert.equal(await h.editor.switchConfig('b'), true);
  assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].revision, 1);
  assert.equal(h.mutations[0].ops.length, 1); assert.deepEqual(h.mutations[0].ops[0].path, ['ui']);
  assert.equal(h.editor.getSnapshot().draft.roles[0].name, 'two');
  h.editor.edit(next => { next.roles[0].name = 'Changed name'; });
  await h.editor.save();
  assert.equal(h.snapshot().user.ui.configs[0].roles[0].name, 'one');
  assert.equal(h.snapshot().user.ui.configs[1].roles[0].name, 'Changed name');
  assert.equal(await h.editor.switchConfig('a'), true);
  assert.deepEqual(compilePluginConfig({ ui: h.snapshot().user.ui }).policy.defaultModel, target('one'));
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
    assert.equal(await h.editor.createConfig(name), false);
  }
  assert.equal(await h.editor.renameConfig('另一套任意名称'), false);
  assert.equal(h.mutations.length, 0);
  const ui = collection(); ui.configs = Array.from({ length: 32 }, (_, index) => preset('c' + index, 'Name ' + index)); ui.activeConfigId = 'c0';
  const full = harness(context, ui);
  assert.equal(await full.editor.createConfig('33rd'), false);
  assert.equal(full.mutations.length, 0);
  assert.equal(await full.editor.renameConfig('Rename at cap'), true);
});

test('dirty, composing, readonly and reset fence every management action', async context => {
  for (const block of [h => h.editor.edit(next => { next.roles[0].name = ''; }), h => h.editor.setComposing(true), h => h.change({ writable: false }),
    // A native mirror that still holds the old ready view must not unlock a reset.
    async h => { h.frozen = true; await h.editor.resetConnection(); }]) {
    const h = harness(context); await block(h); const before = copy(h.editor.getSnapshot().draft);
    assert.equal(await h.editor.switchConfig('b'), false);
    assert.equal(await h.editor.createConfig('New'), false);
    assert.equal(await h.editor.renameConfig('Rename'), false);
    assert.equal(await h.editor.deleteConfig('b', true), false);
    assert.deepEqual(copy(h.editor.getSnapshot().draft), before);
    assert.equal(h.mutations.length, 0);
  }
});

test('a connection reset ends by itself once a fresh mirror arrives, and management resumes', async context => {
  const h = harness(context);
  h.editor.edit(next => { next.roles[0].name = 'Unsaved before reset'; });
  await h.editor.resetConnection();
  const state = h.editor.getSnapshot();
  assert.equal(h.loads, 1); assert.equal(state.connectionReset, false); assert.equal(state.dirty, false);
  assert.equal(state.error, t('connectionChangesNotConfirmed'));
  assert.equal(state.draft.roles[0].name, 'one'); // the host document wins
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
  assert.equal(await h.editor.createConfig('No retry'), false); assert.equal(h.mutations.length, 1);
  const overridden = harness(context);
  overridden.mutate = async (_ns, ops, revision) => { overridden.change({ revision: revision + 1, user: { ui: copy(ops[0].value) } }); return { ok: true }; };
  assert.equal(await overridden.editor.switchConfig('b'), false);
  assert.equal(overridden.editor.getSnapshot().savedButNotLive, true);
  assert.equal(overridden.editor.getSnapshot().canManageConfigs, false);
});

test('malformed inactive policy or collection stays readonly and cannot overwrite source', async context => {
  for (const change of [ui => { ui.activeConfigId = 'missing'; }, ui => { ui.configs[1].defaultModel.model = ''; }, ui => { ui.configs[1].name = 'MY OWN NAME'; }, ui => { ui.configs[0].extra = true; }, ui => { ui.configs = []; }, ui => { ui.configs[1].policy = { schemaVersion: 4 }; }]) {
    const ui = collection(); change(ui); const h = harness(context, ui);
    assert.equal(h.editor.getSnapshot().invalidSource, true);
    assert.equal(await h.editor.renameConfig('Must not overwrite'), false);
    assert.equal(h.mutations.length, 0);
  }
});

test('silent host updates fence stale rename/copy actions instead of retargeting another current set', async context => {
  for (const act of [h => h.editor.renameConfig('Stale name'), h => h.editor.createConfig('Stale copy', true), h => h.editor.switchConfig('b'), h => h.editor.deleteConfig('b', true)]) {
    const h = harness(context); const ui = collection(); ui.activeConfigId = 'b';
    h.change({ revision: 2, user: { ui }, value: { ui } }, false);
    assert.equal(await act(h), false); assert.equal(h.mutations.length, 0);
    assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'b');
  }
});

test('active-policy equality alone cannot acknowledge omitted or altered inactive configurations', async context => {
  const h = harness(context);
  h.mutate = async (_ns, ops, revision) => {
    const actual = copy(ops[0].value); actual.configs[1].roles[0].description = 'Unexpected inactive change';
    h.change({ revision: revision + 1, user: { ui: actual }, value: { ui: actual } }); return { ok: true };
  };
  assert.equal(await h.editor.renameConfig('Rename'), false);
  assert.equal(h.editor.getSnapshot().receiptUnverified, true);
  assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 1);
});

test('normalized effective v7 defaults acknowledge only the matching full raw write', async context => {
  const ui = collection(); delete ui.limits; delete ui.capabilities;
  const h = harness(context, ui);
  h.mutate = async (_ns, ops, revision) => {
    const raw = copy(ops[0].value), effective = copy(raw);
    effective.enabled ??= false; effective.limits = { ...copy(plugin.emptyDraft().limits), ...effective.limits };
    effective.capabilities ??= [];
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
  assert.equal(await h.editor.createConfig('No duplicate'), false);
  assert.equal(await h.editor.switchConfig('a'), false);
  assert.equal(await h.editor.deleteConfig('a', true), false);
  assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'a');
  const raw = copy(h.mutations[0].ops[0].value);
  h.change({ revision: 2, user: { ui: raw }, value: { ui: raw } }); resolve({ ok: true });
  assert.equal(await save, true); assert.equal(h.mutations.length, 1);
  assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'b');
});

test('old rendered role fields, IME, catalog, capability, delete and add callbacks cannot cross sets or ABA', async context => {
  const cases = [
    nodes => fieldOf(nodes, 'input', t('roleName')).props.onChange({ target: { value: 'Late A name' } }),
    nodes => nodes.find(row => row?.type === 'button' && row.props.role === 'switch' && row.props['aria-label'] === t('enabled')).props.onClick(),
    nodes => fieldOf(nodes, 'input', t('maxActivePerModel')).props.onChange({ target: { value: '100' } }),
    nodes => fieldOf(nodes, 'select', t('chooseModel')).props.onChange({ target: { value: plugin.modelKey({ provider: 'p', model: 'two' }) } }),
    nodes => fieldOf(nodes, 'select', t('effort')).props.onChange({ target: { value: plugin.effortKey('high') } }),
    nodes => fieldOf(nodes, 'input', t('roleName')).props.onCompositionStart(),
    nodes => findButton(usageRow(nodes, target('extra', 'high')), 'remove').props.onClick(),
    nodes => findButton(nodes, 'confirmAdd').props.onClick(),
    nodes => fieldOf(nodes, 'textarea', t('description') + ' · p / one').props.onChange({ target: { value: 'Late shared note' } })
  ];
  for (const aba of [false, true]) for (const invoke of cases) {
    const ui = collection(); ui.configs[0].defaultModel = target('one', 'low'); ui.configs[1] = { ...preset('b', 'Other'), defaultModel: target('one', 'low') };
    const h = harness(context, ui), catalog = new plugin.ModelCatalog(h.ctx); context.after(() => catalog.dispose());
    const data = catalogModels(); data.groups[0].models[0].reasoning = { efforts: [{ id: 'low' }, { id: 'high' }] }; catalog.publish(data);
    const view = new plugin.RouterView();
    const old = mount(h, view, { catalog });
    openRole(old);
    old.push(...mount(h, view, { catalog }));
    old.push(...viewOf(h, view, 'advanced', { catalog }));
    old.push(...viewOf(h, view, 'capabilities', { catalog }));
    const usage = viewOf(h, view, 'usage', { catalog }); old.push(...usage);
    findButton(usage, 'addManual').props.onClick();
    fieldOf(mount(h, view, { catalog }), 'select', t('chooseModel')).props.onChange({ target: { value: plugin.modelKey(target('new')) } });
    old.push(...mount(h, view, { catalog }));
    assert.equal(findButton(old, 'confirmAdd').props.disabled, false);
    await h.editor.switchConfig('b'); if (aba) await h.editor.switchConfig('a');
    const before = copy(h.editor.getSnapshot().draft); invoke(old);
    assert.deepEqual(copy(h.editor.getSnapshot().draft), before);
    assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.editor.composing, false); assert.equal(h.timers.size, 0);
    h.editor.setComposing(true);
    fieldOf(old, 'input', t('roleName')).props.onCompositionEnd();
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
  for (const key of ['newConfig', 'copyConfig']) assert.equal(findButton(armed, key).props.disabled, false);
  // Renaming is debounced input, never a commit button.
  assert.equal(findButton(presetRow(armed, 'a'), 'save'), undefined);
  const renameInput = presetRow(armed, 'a').find(node => node?.type === 'input');
  assert.equal(renameInput.props.disabled, false);
  assert.equal(findButton(presetRow(armed, 'c'), 'confirmDeleteConfig').props.disabled, false);
  assert.equal(findButton(presetRow(plain, 'c'), 'switchConfig').props.disabled, false);
  await h.editor.switchConfig('b');
  for (const key of ['newConfig', 'copyConfig']) await findButton(armed, key).props.onClick();
  renameInput.props.onChange({ target: { value: 'Late rename' } });
  await findButton(presetRow(armed, 'c'), 'confirmDeleteConfig').props.onClick();
  await findButton(presetRow(plain, 'c'), 'switchConfig').props.onClick();
  assert.equal(h.mutations.length, 1); assert.equal(h.editor.getSnapshot().configSet.activeConfigId, 'b');
  assert.equal(h.timers.size, 0); // a stale rename input never queues a write
});

test('leaving an unfinished manual addition discards it without altering the draft or writing', async context => {
  const h = harness(context), view = new plugin.RouterView(), catalog = new plugin.ModelCatalog(h.ctx);
  context.after(() => catalog.dispose()); catalog.publish(catalogModels());
  const previous = copy(h.editor.getSnapshot().draft);
  findButton(viewOf(h, view, 'usage', { catalog }), 'addManual').props.onClick();
  const editing = mount(h, view, { catalog });
  assert.equal(findButton(editing, 'confirmAdd').props.disabled, true);
  assert.equal(fieldOf(editing, 'select', t('chooseModel')).props.value, '');
  assert.equal(findButton(editing, 'save'), undefined);
  assert.deepEqual(copy(h.editor.getSnapshot().draft), previous);
  editing.find(row => row?.props?.className === 'dr-back').props.onClick();
  assert.equal(findButton(viewOf(h, view, 'usage', { catalog }), 'confirmAdd'), undefined);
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
  assert.equal(h.editor.edit(next => { next.roles[0].name = 'Blocked'; }), false);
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
  h.editor.edit(next => { next.roles[0].name = 'Pending'; }); h.change({ revision: 5 });
  nodes = mount(h, view);
  assert.ok(nodes.includes(t('conflict')));
  assert.equal(h.editor.getSnapshot().conflicted, false); assert.equal(h.editor.getSnapshot().dirty, false);
  assert.equal(h.mutations.length, 2);
  for (const key of ['retry', 'refresh', 'cancel', 'save', 'add']) assert.equal(findButton(nodes, key), undefined, key);
});

test('fresh host restrictions fence same-revision rendered callbacks without blocking recovery', context => {
  for (const patch of [{ writable: false }, { status: 'loading' }, { value: { ui: { schemaVersion: 99 } } }, { user: { ui: { schemaVersion: 99 } } }]) {
    const h = harness(context), view = new plugin.RouterView();
    openRole(mount(h, view)); const old = mount(h, view);
    const token = h.editor.viewToken(); h.change(patch, false);
    fieldOf(old, 'input', t('roleName')).props.onChange({ target: { value: 'Unsafe' } });
    assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.timers.size, 0);
    assert.equal(h.editor.matchesView(token), false); assert.equal(h.editor.matchesView(token, false), true);
  }
});

test('switch/copy/new/rename/delete only touch preset data and never available models or global settings', async context => {
  const h = harness(context), shared = copy(h.snapshot().user.ui);
  const check = () => { const saved = h.snapshot().user.ui; assert.equal(Object.hasOwn(saved, 'candidates'), false); assert.deepEqual(saved.limits, shared.limits); assert.equal(saved.enabled, shared.enabled); assert.deepEqual(saved.capabilities, shared.capabilities); };
  await h.editor.switchConfig('b'); check();
  await h.editor.createConfig('Copy', true); check();
  await h.editor.createConfig('Blank roles'); check();
  await h.editor.renameConfig('Renamed roles'); check();
  await h.editor.deleteConfig('b', true); check();
  for (const row of h.snapshot().user.ui.configs) assert.ok(Object.keys(row).every(key => ['defaultModel', 'manualModels', 'roles', 'id', 'name'].includes(key)));
});

test('removing and adding manual targets preserves roles, the default and sibling targets', async context => {
  const ui = collection(), h = harness(context, ui), view = new plugin.RouterView(), catalog = new plugin.ModelCatalog(h.ctx);
  context.after(() => catalog.dispose()); catalog.publish(catalogModels());
  const usage = () => mount(h, view, { catalog });
  view.go('usage');
  const oldRemove = findButton(usageRow(usage(), target('extra', 'high')), 'remove');
  oldRemove.props.onClick();
  const confirmRemove = findButton(usage(), 'confirmDeleteConfig');
  assert.equal(confirmRemove.props.disabled, false);
  assert.deepEqual(copy(h.editor.getSnapshot().draft.manualModels), [target('extra', 'high')]);
  confirmRemove.props.onClick();
  assert.equal(findButton(usage(), 'addManual').props.disabled, true);
  assert.equal(await h.editor.save(), true);
  assert.equal(findButton(usage(), 'addManual').props.disabled, false);
  findButton(usage(), 'addManual').props.onClick();
  fieldOf(usage(), 'select', t('chooseModel')).props.onChange({ target: { value: plugin.modelKey(target('new')) } });
  findButton(usage(), 'confirmAdd').props.onClick();
  oldRemove.props.onClick(); // a callback for a removed option cannot remove its replacement
  confirmRemove.props.onClick();
  assert.equal(await h.editor.save(), true);
  const expected = copy(ui); expected.configs[0].manualModels = [target('new')];
  assert.deepEqual(h.snapshot().user.ui, expected);
});

test('preset details retain an offline default; online explicit change preserves all other preset data', async context => {
  const ui = collection();
  const h = harness(context, ui);
  const view = new plugin.RouterView(), catalog = new plugin.ModelCatalog(h.ctx); context.after(() => catalog.dispose());
  const nodes = mount(h, view, { catalog });
  assert.ok(pageOf(nodes, 'main'));
  assert.equal(nodes.filter(row => row?.props?.['data-router-view'] === 'main').length, 1);
  const picker = fieldOf(nodes, 'select', t('chooseModel'));
  assert.equal(picker.props.disabled, true); assert.equal(picker.props.value, plugin.modelKey(target('one')));
  assert.ok(flatten(picker).some(row => row?.type === 'option' && row.props.value === picker.props.value));
  picker.props.onChange({ target: { value: plugin.modelKey(target('new')) } });
  assert.equal(h.editor.getSnapshot().dirty, false);
  catalog.publish(catalogModels());
  const live = fieldOf(mount(h, view, { catalog }), 'select', t('chooseModel'));
  assert.equal(live.props.disabled, false);
  live.props.onChange({ target: { value: plugin.modelKey(target('one')) } });
  assert.equal(h.editor.getSnapshot().dirty, false, 're-selecting the saved default must not dirty the preset');
  assert.equal(h.timers.size, 0, 're-selecting the saved default must not schedule an autosave write');
  live.props.onChange({ target: { value: plugin.modelKey(target('new')) } });
  assert.equal(h.timers.size, 1); assert.equal(h.mutations.length, 0);
  assert.equal(await h.editor.save(), true);
  const expected = copy(ui); expected.configs[0].defaultModel = target('new');
  assert.deepEqual(h.snapshot().user.ui, expected);
  assert.equal(await h.editor.switchConfig('b'), true);
  const afterSwitch = mount(h, view, { catalog });
  assert.equal(fieldOf(afterSwitch, 'select', t('chooseModel')).props.value, plugin.modelKey(target('two')));
  live.props.onChange({ target: { value: plugin.modelKey(target('new')) } });
  assert.equal(h.editor.getSnapshot().dirty, false);
});

test('single-preset default changes are saved in place', async context => {
  const ui = policy();
  const h = harness(context, singlePreset(ui));
  const catalog = new plugin.ModelCatalog(h.ctx); context.after(() => catalog.dispose()); catalog.publish(catalogModels());
  const nodes = mount(h, new plugin.RouterView(), { catalog });
  const picker = fieldOf(nodes, 'select', t('chooseModel'));
  assert.equal(picker.props.disabled, false);
  picker.props.onChange({ target: { value: plugin.modelKey(target('extra')) } });
  assert.equal(await h.editor.save(), true);
  assert.deepEqual(h.snapshot().user.ui, singlePreset({ ...ui, defaultModel: target('extra', 'high') }));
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
    for (const key of ['newConfig', 'copyConfig', 'renameConfig']) assert.ok(presets.some(row => row?.type === 'button' && row.props.children.includes(dictionary[key])), key);
    const remove = presetRow(presets, 'b').find(row => row?.type === 'button' && row.props.children.includes(dictionary.deleteConfig));
    assert.ok(remove);
    deleteNames.push(remove.props['aria-label'] ?? null);
  }
  // The delete control has to name the preset it deletes in both languages.
  assert.deepEqual(deleteNames, [plugin.dictionaries.en.deleteConfig + ' 另一套任意名称', plugin.dictionaries.zh.deleteConfig + ' 另一套任意名称']);
});
