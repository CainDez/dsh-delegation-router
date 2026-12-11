import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { normalizeConfigSets, compileStoredConfig } from '../src/config-sets.js';

let definition;
const React = { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), useState: value => [value, () => {}], useSyncExternalStore: (_subscribe, snapshot) => snapshot(), useRef: value => ({ current: value }), useEffect() {} };
vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), { AbortController, window: { __ModuleLoader__: { load: value => { definition = value; } } } });
const plugin = definition.factory(() => React);
const copy = value => JSON.parse(JSON.stringify(value));
const t = key => plugin.dictionaries.en[key] ?? key;
const policy = (model = 'one') => ({ ...copy(plugin.emptyDraft()), enabled: true, candidates: [{ id: 'same-id', name: model, provider: 'p', model, effort: null }], defaultCandidateId: 'same-id' });
const legacyCollection = () => ({ schemaVersion: 4, enabled: true, candidates: policy().candidates, limits: copy(plugin.emptyDraft().limits), activeConfigId: 'a', configs: [{ id: 'a', name: 'My own name', defaultCandidateId: 'same-id', overrides: [] }, { id: 'b', name: '另一套任意名称', defaultCandidateId: 'same-id', overrides: [{ id: 'same-id', name: 'two', description: 'B role' }] }] });
const collection = () => copy(plugin.configSetFrom({ ui: legacyCollection() }, t('initialConfig')));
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
// The host mounts one settings page at a time; RouterView keeps the active page and the
// open row editor between renders, so a callback captured by an earlier render stays stale.
const mount = (h, ui, props = {}) => flatten(plugin.RouterSettings({ editor: h.editor, ui, t, ...props }));
const viewOf = (h, ui, view, props) => { ui.go(view); return mount(h, ui, props); };
const pageOf = (nodes, view) => nodes.find(node => node?.props?.['data-router-view'] === view);
const findButton = (nodes, key, translate = t) => nodes.find(node => node?.type === 'button' && node.props.children.includes(translate(key)));
const fieldOf = (nodes, type, label) => nodes.find(node => node?.type === type && node.props['aria-label'] === label);
const hasClass = (node, name) => typeof node?.props?.className === 'string' && node.props.className.split(' ').includes(name);
const starOf = (nodes, id) => flatten(nodes.find(node => hasClass(node, 'dr-row') && flatten(node).some(child => child?.props?.['data-candidate'] === id)))
  .find(node => node?.type === 'button' && hasClass(node, 'dr-star'));
const presetRow = (nodes, id) => flatten(nodes.find(node => node?.props?.['data-preset-row'] === id));
// Rendered handlers commit without returning their promise; wait for the editor to settle.
const settle = async editor => { for (let i = 0; i < 200; i++) { const state = editor.getSnapshot(); if (!state.saving && !state.reloading) return; await Promise.resolve(); } throw Error('editor did not settle'); };

test('v3/v4 read without writes and first user save materializes isolated v5 presets', async context => {
  const h = harness(context, legacyCollection());
  assert.equal(h.editor.getSnapshot().draft.candidates[0].model, 'one');
  assert.equal(h.editor.getSnapshot().configSet.configs.length, 2);
  assert.equal(h.mutations.length, 0); assert.equal(h.timers.size, 0);
  assert.equal(await h.editor.renameConfig('Migrated'), true);
  const migrated = h.snapshot().user.ui;
  assert.equal(migrated.schemaVersion, 5);
  assert.equal(Object.hasOwn(migrated, 'candidates'), false);
  assert.equal(migrated.configs[1].candidates[0].description, 'B role');
  const old = harness(context, policy());
  old.editor.edit(next => { next.limits.maxActivePerModel = 2; });
  assert.equal(await old.editor.save(), true);
  assert.equal(old.mutations[0].ops[0].value.schemaVersion, 5);
  assert.equal(await old.editor.renameConfig('用户自行命名'), true);
  const saved = old.mutations[1].ops[0].value;
  assert.equal(saved.schemaVersion, 5); assert.equal(saved.configs[0].name, '用户自行命名');
  assert.equal(saved.limits.maxActivePerModel, 2);
  assert.equal(old.snapshot().value.auditFile, 'D:/keep.jsonl');
});

test('new/copy presets preserve enabled state and limits; roles remain independent', async context => {
  const h = harness(context, policy());
  assert.equal(await h.editor.createConfig('  Anything 用户定义  ', true), true);
  let saved = h.snapshot().user.ui;
  assert.equal(saved.configs[1].name, 'Anything 用户定义');
  assert.equal(Object.hasOwn(saved, 'candidates'), false); assert.equal(saved.enabled, true);
  assert.equal(saved.configs[1].defaultCandidateId, 'same-id');
  h.editor.edit(next => { next.candidates[0].description = 'Only copied preset'; next.candidates[0].model = 'changed'; next.limits.maxActivePerModel = 4; });
  assert.equal(await h.editor.save(), true);
  assert.equal(h.snapshot().user.ui.configs[0].candidates[0].model, 'one');
  assert.equal(h.snapshot().user.ui.configs[1].candidates[0].model, 'changed');
  assert.equal(h.snapshot().user.ui.limits.maxActivePerModel, 4);
  assert.equal(await h.editor.switchConfig('config-1'), true);
  assert.equal(h.editor.getSnapshot().draft.candidates[0].model, 'one');
  assert.equal(h.editor.getSnapshot().draft.candidates[0].description ?? '', '');
  assert.equal(await h.editor.createConfig('Empty roles'), true);
  saved = h.snapshot().user.ui;
  assert.equal(saved.configs.length, 3);
  assert.equal(saved.enabled, true); assert.equal(saved.configs[0].candidates[0].model, 'one');
  assert.equal(h.editor.getSnapshot().draft.candidates[0].description ?? '', '');
  assert.equal(saved.configs[2].defaultCandidateId, 'same-id');
  assert.equal(saved.limits.maxActivePerModel, 4);
  assert.equal(h.timers.size, 0); normalizeConfigSets(saved);
});

test('switch persists one CAS transaction and edits affect only the selected configuration', async context => {
  const h = harness(context);
  assert.equal(await h.editor.switchConfig('b'), true);
  assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].revision, 1);
  assert.equal(h.mutations[0].ops.length, 1); assert.deepEqual(h.mutations[0].ops[0].path, ['ui']);
  assert.equal(h.editor.getSnapshot().draft.candidates[0].name, 'two');
  h.editor.edit(next => { next.candidates[0].name = 'Changed name'; });
  await h.editor.save();
  assert.equal(h.snapshot().user.ui.configs[0].candidates[0].name, 'one');
  assert.equal(h.snapshot().user.ui.configs[1].candidates[0].name, 'Changed name');
  assert.equal(await h.editor.switchConfig('a'), true);
  assert.equal(compileStoredConfig(h.snapshot().user.ui).candidates[0].model, 'one');
  assert.equal(h.snapshot().value.auditFile, 'D:/keep.jsonl');
});

test('rename preserves id and all policies; delete requires confirmation, never deletes active or last', async context => {
  const h = harness(context); const before = copy(h.snapshot().user.ui.configs.map(row => row.candidates));
  assert.equal(await h.editor.renameConfig('Free-form 设计 & work'), true);
  assert.equal(h.snapshot().user.ui.activeConfigId, 'a');
  assert.deepEqual(h.snapshot().user.ui.configs.map(row => row.candidates), before);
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
  const ui = collection(); ui.configs = Array.from({ length: 32 }, (_, index) => ({ id: 'c' + index, name: 'Name ' + index, defaultCandidateId: 'same-id', candidates: policy().candidates })); ui.activeConfigId = 'c0';
  const full = harness(context, ui);
  assert.equal(await full.editor.createConfig('33rd'), false);
  assert.equal(full.mutations.length, 0);
  assert.equal(await full.editor.renameConfig('Rename at cap'), true);
});

test('dirty, composing, readonly and reset fence every management action', async context => {
  for (const block of [h => h.editor.edit(next => { next.candidates[0].name = ''; }), h => h.editor.setComposing(true), h => h.change({ writable: false }),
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
  h.editor.edit(next => { next.candidates[0].name = 'Unsaved before reset'; });
  await h.editor.resetConnection();
  const state = h.editor.getSnapshot();
  assert.equal(h.loads, 1); assert.equal(state.connectionReset, false); assert.equal(state.dirty, false);
  assert.equal(state.error, t('connectionChangesNotConfirmed'));
  assert.equal(state.draft.candidates[0].name, 'one'); // the host document wins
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
  for (const change of [ui => { ui.activeConfigId = 'missing'; }, ui => { ui.configs[1].candidates[0].model = ''; }, ui => { ui.configs[1].name = 'MY OWN NAME'; }, ui => { ui.configs[0].extra = true; }, ui => { ui.configs = []; }, ui => { ui.configs[1].policy = { schemaVersion: 4 }; }]) {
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
    const actual = copy(ops[0].value); actual.configs[1].candidates[0].description = 'Unexpected inactive change';
    h.change({ revision: revision + 1, user: { ui: actual }, value: { ui: actual } }); return { ok: true };
  };
  assert.equal(await h.editor.renameConfig('Rename'), false);
  assert.equal(h.editor.getSnapshot().receiptUnverified, true);
  assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 1);
});

test('normalized effective v5 defaults acknowledge only the matching full raw write', async context => {
  const ui = collection(); delete ui.limits;
  const h = harness(context, ui);
  h.mutate = async (_ns, ops, revision) => {
    const raw = copy(ops[0].value), effective = copy(raw);
    effective.enabled ??= false; effective.limits = { ...copy(plugin.emptyDraft().limits), ...effective.limits };
    effective.configs = effective.configs.map(row => ({ ...row, candidates: row.candidates.map(candidate => ({ description: '', ...candidate })) }));
    h.change({ revision: revision + 1, user: { ui: raw }, value: { ui: effective } }); return { ok: true };
  };
  assert.equal(await h.editor.renameConfig('Still active'), true);
  assert.equal(h.editor.getSnapshot().saved, true);
});

test('receipt comparison distinguishes inherited preset descriptions from explicit clears', async context => {
  const ui = legacyCollection(); ui.candidates[0].description = 'Inherited global description';
  ui.configs[1].overrides = [{ id: 'same-id', name: 'Role B' }];
  const h = harness(context, ui);
  h.mutate = async (_ns, ops, revision) => {
    const raw = copy(ops[0].value), effective = copy(raw);
    effective.configs[1].candidates[0].description = '';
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

test('old rendered manual fields, IME, catalog, delete and add callbacks cannot cross sets or ABA', async context => {
  const cases = [
    nodes => fieldOf(nodes, 'input', t('name')).props.onChange({ target: { value: 'Late A name' } }),
    nodes => nodes.find(row => row?.type === 'button' && row.props.role === 'switch' && row.props['aria-label'] === t('enabled')).props.onClick(),
    nodes => fieldOf(nodes, 'input', t('maxActivePerModel')).props.onChange({ target: { value: '100' } }),
    nodes => starOf(nodes, 'same-id').props.onClick(),
    nodes => fieldOf(nodes, 'select', t('chooseModel')).props.onChange({ target: { value: plugin.modelKey({ provider: 'p', model: 'two' }) } }),
    nodes => fieldOf(nodes, 'select', t('effort')).props.onChange({ target: { value: plugin.effortKey(null) } }),
    nodes => fieldOf(nodes, 'input', t('name')).props.onCompositionStart(),
    nodes => findButton(nodes, 'remove').props.onClick(),
    nodes => findButton(nodes, 'addCandidate').props.onClick()
  ];
  for (const aba of [false, true]) for (const invoke of cases) {
    const ui = collection(); ui.configs[1].candidates = policy().candidates;
    const h = harness(context, ui), catalog = new plugin.ModelCatalog(h.ctx); context.after(() => catalog.dispose());
    catalog.publish({ status: 'ready', groups: [{ id: 'p', name: 'P', models: [{ id: 'one' }, { id: 'two' }] }], failures: [] });
    // Every control that can change preset A: the row list, the opened row editor and the quotas page.
    const view = new plugin.RouterView();
    const old = mount(h, view, { catalog });
    view.open(h.editor.getSnapshot().draft.candidates[0]);
    old.push(...mount(h, view, { catalog }));
    old.push(...viewOf(h, view, 'advanced', { catalog }));
    await h.editor.switchConfig('b'); if (aba) await h.editor.switchConfig('a');
    const before = copy(h.editor.getSnapshot().draft); invoke(old);
    assert.deepEqual(copy(h.editor.getSnapshot().draft), before);
    assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.editor.composing, false); assert.equal(h.timers.size, 0);
    h.editor.setComposing(true);
    fieldOf(old, 'input', t('name')).props.onCompositionEnd();
    assert.equal(h.editor.composing, true);
  }
});

test('old rendered management actions cannot rename, copy, delete or switch a new current configuration', async context => {
  // A third preset keeps the stale switch and delete targets distinct from the new current one.
  const ui = collection();
  ui.configs.push({ id: 'c', name: 'Third preset', defaultCandidateId: 'same-id', candidates: policy().candidates });
  const h = harness(context, ui);
  const view = new plugin.RouterView();
  const plain = viewOf(h, view, 'presets');
  view.update({ newName: 'New custom name', renameId: 'a', renameName: 'New custom name', deleteId: 'c' });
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

test('leaving an unfinished new candidate discards only that row and never writes', async context => {
  const h = harness(context);
  const view = new plugin.RouterView();
  const main = mount(h, view);
  findButton(main, 'addCandidate').props.onClick();
  const added = h.editor.getSnapshot().draft.candidates[1];
  assert.equal(view.getSnapshot().editing.id, added.id);
  const editing = mount(h, view);
  assert.equal(h.editor.getSnapshot().dirty, true);
  assert.equal(h.mutations.length, 0); assert.equal(h.timers.size, 0); // an unfinished row is never eligible to save
  assert.equal(findButton(editing, 'save'), undefined); assert.equal(findButton(editing, 'add'), undefined);
  findButton(editing, 'backToModelList').props.onClick();
  const state = h.editor.getSnapshot();
  assert.equal(state.draft.candidates.length, 1); assert.equal(state.draft.candidates[0].id, 'same-id');
  assert.equal(state.dirty, false); assert.equal(h.mutations.length, 0); assert.equal(h.timers.size, 0);
  assert.equal(view.getSnapshot().editing, undefined);
});

test('preset rename is debounced input: only the latest name persists, and only for the active preset', async context => {
  const h = harness(context);
  assert.equal(h.editor.getSnapshot().canManageConfigs, true);
  h.editor.scheduleRename('First name', 'a');
  assert.equal(h.editor.getSnapshot().renamePending, true);
  assert.equal(h.timers.size, 1); assert.equal(h.mutations.length, 0);
  // Editing is fenced while a rename is pending.
  assert.equal(h.editor.edit(next => { next.candidates[0].name = 'Blocked'; }), false);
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
  h.editor.edit(next => { next.candidates[0].name = 'Pending'; }); h.change({ revision: 5 });
  nodes = mount(h, view);
  assert.ok(nodes.includes(t('conflict')));
  assert.equal(h.editor.getSnapshot().conflicted, false); assert.equal(h.editor.getSnapshot().dirty, false);
  assert.equal(h.mutations.length, 2);
  for (const key of ['retry', 'refresh', 'cancel', 'save', 'add']) assert.equal(findButton(nodes, key), undefined, key);
});

test('fresh host restrictions fence same-revision rendered callbacks without blocking recovery', context => {
  for (const patch of [{ writable: false }, { status: 'loading' }, { value: { ui: { schemaVersion: 99 } } }, { user: { ui: { schemaVersion: 99 } } }]) {
    const h = harness(context), view = new plugin.RouterView();
    view.open(h.editor.getSnapshot().draft.candidates[0]);
    const old = mount(h, view);
    const token = h.editor.viewToken(); h.change(patch, false);
    fieldOf(old, 'input', t('name')).props.onChange({ target: { value: 'Unsafe' } });
    assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.timers.size, 0);
    assert.equal(h.editor.matchesView(token), false); assert.equal(h.editor.matchesView(token, false), true);
  }
});

test('switch/copy/new/rename/delete only touch preset data and never available models or global settings', async context => {
  const h = harness(context), shared = copy(h.snapshot().user.ui);
  const check = () => { const saved = h.snapshot().user.ui; assert.equal(Object.hasOwn(saved, 'candidates'), false); assert.deepEqual(saved.limits, shared.limits); assert.equal(saved.enabled, shared.enabled); };
  await h.editor.switchConfig('b'); check();
  await h.editor.createConfig('Copy', true); check();
  await h.editor.createConfig('Blank roles'); check();
  await h.editor.renameConfig('Renamed roles'); check();
  await h.editor.deleteConfig('b', true); check();
  for (const preset of h.snapshot().user.ui.configs) assert.deepEqual(Object.keys(preset).sort(), ['candidates', 'defaultCandidateId', 'id', 'name']);
});

test('delete then add in the preset editor does not reuse a persisted profile identity', async context => {
  { const target = 'preset';
    const ui = collection(), extra = { id: 'candidate-1', name: 'Old extra', provider: 'p', model: 'old', effort: null };
    ui.configs[0].candidates.push(extra); ui.configs[1].candidates.push(extra);
    const h = harness(context, ui);
    assert.equal(h.editor.removeCandidate(extra.id, target), true);
    assert.equal(h.editor.addCandidate(target), true);
    const added = h.editor.candidateRows(target).at(-1);
    assert.notEqual(added.id, extra.id);
    h.editor.edit(next => Object.assign(next.candidates.at(-1), { name: 'New extra', provider: 'p', model: 'new', effort: null }), target);
    assert.equal(await h.editor.save(), true);
    const saved = h.snapshot().user.ui;
    assert.equal(h.editor.candidateRows(target).at(-1).model, 'new');
    assert.deepEqual(saved.configs[1].candidates, ui.configs[1].candidates);
    assert.equal(Object.hasOwn(saved, 'candidates'), false);
  }
});

test('preset details offer a saved default without a catalog; autosave preserves all other preset data', async context => {
  const ui = legacyCollection();
  ui.candidates[0].description = 'Global description';
  ui.candidates.push({ ...ui.candidates[0], id: 'extra', effort: 'high' });
  ui.configs[0].overrides = [{ id: 'same-id', name: 'Primary role' }];
  delete ui.configs[1].overrides;
  const h = harness(context, ui);
  const view = new plugin.RouterView();
  const nodes = mount(h, view);
  const stars = flatten(pageOf(nodes, 'main')).filter(node => node?.type === 'button' && hasClass(node, 'dr-star'));
  assert.equal(nodes.filter(row => row?.props?.['data-router-view'] === 'main').length, 1);
  const picker = starOf(nodes, 'same-id');
  assert.ok(picker); assert.equal(picker.props.disabled, false); assert.equal(picker.props['aria-pressed'], true);
  assert.equal(stars.length, 2); assert.equal(stars.filter(row => row.props['aria-pressed'] === true).length, 1);
  assert.deepEqual(nodes.filter(row => row?.props?.['data-candidate']).map(row => [row.props['data-candidate'], flatten(row).filter(node => typeof node === 'string')]), [
    ['same-id', ['Primary role', t('defaultBadge'), 'p / one / ' + t('defaultCandidateNoEffort'), 'Global description']],
    ['extra', ['one', 'p / one / high', 'Global description']]
  ]);
  // Re-selecting the saved default is not a change; a star has no empty or unknown choice to reject.
  picker.props.onClick();
  assert.equal(h.editor.getSnapshot().dirty, false, 're-selecting the saved default must not dirty the preset');
  assert.equal(h.timers.size, 0, 're-selecting the saved default must not schedule an autosave write');
  starOf(nodes, 'extra').props.onClick();
  assert.equal(h.timers.size, 1); assert.equal(h.mutations.length, 0);
  assert.equal(await h.editor.save(), true);
  const expected = copy(plugin.configSetFrom({ ui }, t('initialConfig'))); expected.configs[0].defaultCandidateId = 'extra';
  assert.deepEqual(h.snapshot().user.ui, expected);
  assert.equal(await h.editor.switchConfig('b'), true);
  const afterSwitch = mount(h, view);
  assert.equal(starOf(afterSwitch, 'same-id').props['aria-pressed'], true);
  assert.equal(starOf(afterSwitch, 'extra').props['aria-pressed'], false);
  starOf(nodes, 'extra').props.onClick();
  assert.equal(h.editor.getSnapshot().dirty, false);
});

test('legacy single-policy defaults remain editable and migrate with the preset', async context => {
  const ui = policy(); ui.candidates.push({ id: 'extra', name: 'Extra', provider: 'p', model: 'extra', effort: null });
  const h = harness(context, ui);
  const nodes = mount(h, new plugin.RouterView());
  const star = starOf(nodes, 'extra');
  assert.equal(star.props['aria-label'], t('setDefault') + ' · Extra');
  assert.equal(star.props.disabled, false);
  star.props.onClick();
  assert.equal(await h.editor.save(), true);
  assert.deepEqual(h.snapshot().user.ui, copy(plugin.configSetFrom({ ui: { ...ui, defaultCandidateId: 'extra' } }, t('initialConfig'))));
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
