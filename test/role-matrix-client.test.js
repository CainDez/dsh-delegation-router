import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { normalizeConfigSets } from '../src/config.js';

let definition;
vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), {
  window: { __ModuleLoader__: { load(entry) { definition = entry; } } }
});
const plugin = definition.factory(() => ({
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useSyncExternalStore: (_subscribe, snapshot) => snapshot(), useRef: value => ({ current: value }), useEffect() {}
}));
const copy = value => JSON.parse(JSON.stringify(value));
const t = key => plugin.dictionaries.en[key];
const quick = { provider: 'p', model: 'mini', effort: null };
const deep = { provider: 'p', model: 'full', effort: 'high' };
const level = (name = 'Routine', target = quick) => ({ name, criteria: 'Use for ' + name, ...target });
const blankLevel = { name: '', criteria: '', provider: '', model: '', effort: '' };
const role = (id = 'review', name = 'Review') => ({ id, name, description: 'Find defects', handoff: 'Return unresolved risks',
  levels: [level(), level('Complex', deep)] });
const collection = () => ({ schemaVersion: 7, enabled: true, activeConfigId: 'a', limits: copy(plugin.emptyDraft().limits),
  capabilities: [{ provider: 'p', model: 'mini', description: 'Small changes' }],
  configs: ['a', 'b'].map(id => ({ id, name: 'Preset ' + id, defaultModel: { ...quick }, roles: [role()] })) });

function harness(context, ui = collection()) {
  let host = { status: 'ready', writable: true, revision: 1, value: { ui: copy(ui) }, user: { ui: copy(ui) } };
  const timers = new Set(), mutations = [], listeners = new Set();
  const h = {
    ui: new plugin.RouterView(), timers, mutations, saved: () => host.user.ui,
    change(patch, notify = true) { host = { ...host, ...patch }; if (notify) for (const listener of listeners) listener(); },
    mutate(value, revision) {
      h.change({ revision: revision + 1, user: { ui: value }, value: { ui: copy(value) } });
      return { ok: true };
    },
    async flush() {
      assert.equal(timers.size, 1);
      for (const fn of [...timers]) { timers.delete(fn); fn(); }
      for (let i = 0; i < 20 && h.state().saving; i++) await Promise.resolve();
      assert.equal(h.state().saving, false);
    }
  };
  const form = { getSnapshot: () => host, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const ctx = { configForms: { get: () => form, describe: () => ({ async load() {} }) }, remote: { settings: {
    async mutate(ns, ops, revision) {
      mutations.push(copy({ ns, ops, revision }));
      return h.mutate(copy(ops[0].value), revision);
    }
  } } };
  h.editor = new plugin.RouterEditor(ctx, t, {
    setTimeout(fn, ms) { assert.equal(ms, 600); timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); }
  });
  h.state = h.editor.getSnapshot;
  h.catalog = new plugin.ModelCatalog(ctx);
  h.catalog.publish({ status: 'ready', groups: [{ id: 'p', name: 'Provider', models: [
    { id: 'mini', name: 'Quick' }, { id: 'full', name: 'Deep', reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }], defaultEffort: 'high' } },
    { id: 'extra', name: 'Extra', reasoning: { efforts: [{ id: 'custom', name: 'Custom' }] } }
  ] }], failures: [] });
  context.after(() => { h.editor.dispose(); h.catalog.dispose(); });
  return h;
}

// Inspect the native settings component's callbacks, as in config-sets-client.
function flatten(node) {
  if (node == null || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node !== 'object') return [node];
  if (typeof node.type === 'function') return flatten(node.type(node.props));
  return [node, ...flatten(node.props.children)];
}
const settings = (h, translate = t) => flatten(plugin.RouterSettings({ editor: h.editor, catalog: h.catalog, ui: h.ui, t: translate }));
const button = (nodes, key) => nodes.find(node => node?.type === 'button' && node.props.children.includes(t(key)));
const byLabel = (nodes, key, ordinal) => nodes.find(node => node?.props?.['aria-label'] === (ordinal ? `L${ordinal} · ` : '') + t(key));
const roleRow = (nodes, id = 'review') => nodes.find(node => node?.props?.['data-role-id'] === id);
const click = (h, key) => button(settings(h), key).props.onClick();
const fill = (h, key, value, ordinal) => byLabel(settings(h), key, ordinal).props.onChange({ target: { value } });
const text = nodes => nodes.filter(item => typeof item === 'string').join(' ');

test('an empty preset can start with a role, choosing any native model and exact effort without inferring a default', async context => {
  const ui = collection(); ui.enabled = false;
  ui.configs[0] = { id: 'a', name: 'Blank' };
  const h = harness(context, ui), nodes = settings(h);
  assert.ok(nodes.includes(t('rolesEmpty')));
  assert.equal(button(nodes, 'addRole').props.disabled, false);
  button(nodes, 'addRole').props.onClick();
  assert.deepEqual(copy(h.state().draft.roles[0].levels), [blankLevel]);
  fill(h, 'roleName', 'Review'); fill(h, 'levelName', 'First', 1); fill(h, 'levelCriteria', 'Tests', 1);
  fill(h, 'chooseModel', plugin.modelKey({ provider: 'p', model: 'extra' }), 1);
  assert.equal(h.state().draft.roles[0].levels[0].effort, ''); assert.equal(h.timers.size, 0);
  fill(h, 'effort', 'null', 1); assert.equal(h.timers.size, 0);
  assert.deepEqual(h.saved(), ui);
  fill(h, 'effort', plugin.effortKey('custom'), 1); await h.flush();
  assert.deepEqual(h.saved().configs[0].roles[0].levels, [{ name: 'First', criteria: 'Tests', provider: 'p', model: 'extra', effort: 'custom' }]);
  assert.equal(h.saved().configs[0].defaultModel, undefined); assert.equal(h.saved().enabled, false);
  assert.deepEqual(h.saved().configs[1], ui.configs[1]);
});

test('legacy omission survives unrelated writes, discarded first role and copies; clearing the last stored role is explicit', async context => {
  const ui = collection(); delete ui.configs[0].roles;
  const h = harness(context, ui);
  assert.equal(Object.hasOwn(h.state().draft, 'roles'), false);
  click(h, 'addRole');
  assert.deepEqual(copy(h.state().draft.roles), [{ id: 'role-1', name: '', levels: [blankLevel] }]);
  assert.equal(h.timers.size, 0);
  click(h, 'removeRole'); click(h, 'confirmDeleteConfig');
  assert.equal(h.state().dirty, false); assert.equal(h.timers.size, 0);
  assert.equal(await h.editor.renameConfig('Renamed'), true);
  assert.equal(await h.editor.createConfig('Copy', true), true);
  for (const index of [0, 2]) assert.equal(Object.hasOwn(h.saved().configs[index], 'roles'), false);
  assert.equal(await h.editor.switchConfig('b'), true);
  roleRow(settings(h)).props.onClick(); click(h, 'removeRole');
  assert.equal(h.timers.size, 0); click(h, 'cancelDeleteConfig');
  assert.equal(h.state().draft.roles.length, 1);
  click(h, 'removeRole'); click(h, 'confirmDeleteConfig'); await h.flush();
  assert.deepEqual(h.saved().configs[1].roles, []);
  assert.equal(h.saved().enabled, true); assert.deepEqual(h.saved().configs[1].defaultModel, quick);
  assert.equal(await h.editor.createConfig('Cleared copy', true), true);
  assert.deepEqual(h.saved().configs[3].roles, []);
});

test('Back discards only blank new roles, leaving the original preset switchable without a write', async context => {
  for (const original of [undefined, [], [role()]]) {
    const ui = collection();
    if (original === undefined) delete ui.configs[0].roles; else ui.configs[0].roles = original;
    const h = harness(context, ui);
    click(h, 'addRole'); const oldBack = button(settings(h), 'back'); click(h, 'addLevel');
    oldBack.props.onClick(); assert.ok(byLabel(settings(h), 'levelName', 2));
    click(h, 'back');
    assert.deepEqual(copy(h.state().configSet), ui); assert.equal(h.state().dirty, false);
    assert.equal(h.timers.size, 0); assert.equal(h.mutations.length, 0);
    assert.equal(await h.editor.switchConfig('b'), true);
  }
});

test('optional role notes distinguish an explicit blank from an absent field when text is cleared', async context => {
  const ui = collection(); ui.configs[0].roles[0].description = '';
  const h = harness(context, ui); roleRow(settings(h)).props.onClick();
  fill(h, 'roleDescription', 'Temporary'); fill(h, 'roleDescription', '');
  assert.deepEqual(copy(h.state().draft.roles), ui.configs[0].roles);
  assert.equal(h.timers.size, 0); assert.equal(h.state().dirty, false);
  fill(h, 'roleHandoff', ''); await h.flush();
  assert.deepEqual(h.saved().configs[0].roles[0], { ...ui.configs[0].roles[0], handoff: '' });
});

test('Back preserves an unnamed role as soon as it has notes, a partial level or a direct model choice', context => {
  for (const [field, value, ordinal] of [['roleHandoff', 'Ask first'], ['levelCriteria', 'Some input', 1], ['chooseModel', plugin.modelKey(quick), 1]]) {
    const h = harness(context); click(h, 'addRole'); fill(h, field, value, ordinal); click(h, 'back');
    const row = roleRow(settings(h), 'role-1'); assert.ok(flatten(row).includes('role-1'));
    assert.equal(h.state().dirty, true); assert.equal(h.timers.size, 0); assert.equal(h.mutations.length, 0);
    row.props.onClick(); assert.equal(byLabel(settings(h), field, ordinal).props.value, value);
  }
  const h = harness(context); roleRow(settings(h)).props.onClick();
  h.editor.edit(next => { next.roles[0] = { id: 'review', name: '', levels: [blankLevel] }; });
  click(h, 'back'); assert.ok(roleRow(settings(h))); assert.equal(h.mutations.length, 0);
});

test('saving keeps text inputs focusable but rejects edits and disables actions until a verified receipt', async context => {
  const h = harness(context), accept = h.mutate;
  let finish;
  h.mutate = (...args) => new Promise(resolve => { finish = () => resolve(accept(...args)); });
  roleRow(settings(h)).props.onClick(); fill(h, 'roleDescription', 'Editing');
  const pending = h.flush(), during = settings(h);
  assert.equal(h.state().saving, true); assert.equal(h.state().receiptUnverified, true);
  for (const input of [byLabel(during, 'roleName'), byLabel(during, 'roleDescription'), byLabel(during, 'levelCriteria', 1)]) {
    assert.equal(input.props.readOnly, true); assert.equal(input.props.disabled, false);
  }
  for (const key of ['chooseModel', 'effort']) assert.equal(byLabel(during, key, 1).props.disabled, true);
  assert.equal(button(during, 'addLevel').props.disabled, true);
  fill(h, 'roleDescription', 'Must not apply'); assert.equal(h.state().draft.roles[0].description, 'Editing');
  finish(); await pending;
  assert.equal(h.mutations.length, 1); assert.equal(h.saved().configs[0].roles[0].description, 'Editing');
  assert.equal(byLabel(settings(h), 'roleDescription').props.readOnly, false);
  h.mutate = () => ({ ok: true }); fill(h, 'roleDescription', 'Unverified'); await h.flush();
  assert.equal(h.state().receiptUnverified, true); assert.equal(byLabel(settings(h), 'roleDescription').props.disabled, true);
});

test('the overview shows exact models and efforts, while a model used by a level shares its global note', context => {
  const h = harness(context);
  assert.equal(roleRow(settings(h)).props['aria-label'], [t('editRole'), 'Review', t('levels') + ': 2'].join(' · '));
  assert.ok(flatten(roleRow(settings(h))).includes('p / full / high'));
  roleRow(settings(h)).props.onClick(); fill(h, 'chooseModel', plugin.modelKey(quick), 2);
  assert.equal(settings(h).filter(item => item === 'Small changes').length, 2);
  click(h, 'back');
  assert.equal(flatten(roleRow(settings(h))).filter(item => item === 'p / mini / ' + t('noEffortLabel')).length, 2);
  assert.deepEqual(copy(h.state().draft.defaultModel), quick);
});

test('new presets keep only the default; copies isolate edits, share global notes and never turn on routing', async context => {
  const ui = collection(); ui.enabled = false;
  ui.configs[0].manualModels = [deep];
  const h = harness(context, ui);
  assert.equal(await h.editor.createConfig('Copy', true), true);
  roleRow(settings(h)).props.onClick();
  fill(h, 'roleName', 'Audit'); fill(h, 'roleDescription', 'Assess risks'); fill(h, 'roleHandoff', 'Return if blocked');
  fill(h, 'levelName', 'Routine checks', 1); fill(h, 'levelCriteria', 'Local edits', 1); fill(h, 'chooseModel', plugin.modelKey(deep), 1);
  assert.deepEqual(h.saved().configs[2].roles, ui.configs[0].roles);
  assert.deepEqual(copy(h.state().configSet.configs[0]), ui.configs[0]);
  await h.flush();
  assert.deepEqual(h.saved().configs[2].roles, [{ id: 'review', name: 'Audit', description: 'Assess risks', handoff: 'Return if blocked', levels: [
    { name: 'Routine checks', criteria: 'Local edits', ...deep }, level('Complex', deep)
  ] }]);
  assert.equal(h.saved().schemaVersion, 7); assert.equal(h.saved().enabled, false);
  assert.equal(h.mutations.length, 2); assert.equal(h.mutations[1].revision, 2);
  assert.deepEqual(h.mutations[1].ops.map(op => [op.op, op.path]), [['set', ['ui']]]);
  assert.equal(await h.editor.createConfig('Clean preset'), true);
  const fresh = h.saved().configs[3];
  assert.deepEqual(fresh, { id: 'config-2', name: 'Clean preset', defaultModel: quick });
  assert.deepEqual(h.saved().configs[2].manualModels, [deep]); assert.deepEqual(h.saved().capabilities, ui.capabilities);
  assert.deepEqual(h.saved().configs.slice(0, 2), ui.configs); normalizeConfigSets(h.saved());
});

test('completion and IME gate the one debounced write; level changes renumber and invalidate stale position handlers', async context => {
  const h = harness(context); click(h, 'addRole');
  fill(h, 'roleName', 'Design'); fill(h, 'levelName', 'Default', 1); fill(h, 'levelCriteria', 'All tasks', 1);
  assert.ok(text(settings(h)).includes(t('invalidTarget')));
  assert.equal(h.timers.size, 0); assert.equal(await h.editor.switchConfig('b'), false);
  assert.equal(button(settings(h), 'removeLevel'), undefined);
  fill(h, 'chooseModel', plugin.modelKey(quick), 1);
  assert.equal(h.timers.size, 1);
  const name = byLabel(settings(h), 'roleName'); name.props.onCompositionStart();
  fill(h, 'roleName', '设计'); assert.equal(h.timers.size, 0);
  name.props.onCompositionEnd(); await h.flush();
  assert.equal(h.saved().configs[0].roles[1].name, '设计');
  assert.equal(h.saved().configs[0].roles[1].levels.length, 1);
  click(h, 'addLevel'); assert.equal(h.timers.size, 0);
  fill(h, 'levelName', 'DEFAULT', 2);
  const duplicate = settings(h);
  for (const ordinal of [1, 2]) {
    const field = byLabel(duplicate, 'levelName', ordinal);
    assert.equal(field.props['aria-invalid'], true);
    assert.ok(duplicate.some(node => node?.props?.id === field.props['aria-describedby'] && node.props.children.includes(t('duplicateLevel'))));
  }
  fill(h, 'levelName', 'Hard', 2); fill(h, 'levelCriteria', 'High risk', 2); fill(h, 'chooseModel', plugin.modelKey(deep), 2);
  const old = settings(h);
  byLabel(old, 'removeLevel', 1).props.onClick(); click(h, 'confirmDeleteConfig'); click(h, 'addLevel');
  byLabel(old, 'levelName', 1).props.onChange({ target: { value: 'Stale' } });
  byLabel(old, 'chooseModel', 1).props.onChange({ target: { value: plugin.modelKey(quick) } });
  byLabel(old, 'effort', 2).props.onChange({ target: { value: plugin.effortKey('low') } });
  byLabel(old, 'removeLevel', 2).props.onClick();
  assert.equal(h.state().draft.roles[1].levels[0].name, 'Hard'); assert.equal(h.state().draft.roles[1].levels.length, 2);
  byLabel(settings(h), 'removeLevel', 2).props.onClick(); await h.flush();
  assert.deepEqual(h.saved().configs[0].roles[1].levels, [{ name: 'Hard', criteria: 'High risk', ...deep }]);
  assert.equal(h.mutations.length, 2); normalizeConfigSets(h.saved());
});

test('deleting a populated level requires fresh confirmation, including after editing or cancelling', context => {
  const h = harness(context); roleRow(settings(h)).props.onClick();
  const ask = () => byLabel(settings(h), 'removeLevel', 1).props.onClick();
  ask(); const first = settings(h);
  assert.ok(text(first).includes('L1 · Routine · ' + t('removeLevelWarning')));
  assert.equal(h.state().dirty, false); assert.equal(h.timers.size, 0);
  click(h, 'cancelDeleteConfig'); button(first, 'confirmDeleteConfig').props.onClick();
  assert.equal(h.state().dirty, false);
  ask(); const second = settings(h);
  fill(h, 'levelName', 'Revised', 1); button(second, 'confirmDeleteConfig').props.onClick();
  assert.equal(button(settings(h), 'confirmDeleteConfig'), undefined);
  assert.equal(h.state().draft.roles[0].levels.length, 2);
  ask(); const third = settings(h); h.change({ revision: 2 });
  button(third, 'confirmDeleteConfig').props.onClick();
  assert.deepEqual(copy(h.state().draft.roles), [role()]); assert.equal(h.timers.size, 0); assert.equal(h.mutations.length, 0);
});

test('client and shared policy reject malformed matrices, obsolete references, invalid targets and oversized values', async context => {
  const base = collection();
  for (const [reason, change] of [
    ['invalidRoles', row => { row.roles = {}; }],
    ['invalidRoles', row => { row.roles = Array.from({ length: 33 }, (_, i) => role('r' + i, 'R' + i)); }],
    ['invalidRoleId', row => { row.roles[0].id = 'wrong:id'; }],
    ['invalidRoleId', row => { row.roles.push(role('review', 'Second')); }],
    ['invalidRoleName', row => { row.roles[0].name = ' Trim'; }],
    ['invalidRoleName', row => { row.roles[0].name = 'x'.repeat(121); }],
    ['duplicateRole', row => { row.roles.push(role('other', 'REVIEW')); }],
    ['invalidRoleNotes', row => { row.roles[0].description = 'bad\nline'; }],
    ['invalidRoleNotes', row => { row.roles[0].handoff = 'x'.repeat(501); }],
    ['invalidRoleShape', row => { row.roles[0].extra = 'private'; }],
    ['invalidRoleShape', row => { row.roles[0].levels[0].number = 3; }],
    ['invalidLevels', row => { row.roles[0].levels = []; }],
    ['invalidLevels', row => { row.roles[0].levels = Array.from({ length: 9 }, (_, i) => level('L' + i)); }],
    ['invalidLevelName', row => { row.roles[0].levels[0].name = 'x'.repeat(81); }],
    ['duplicateLevel', row => { row.roles[0].levels[1].name = 'rOUTINE'; }],
    ['invalidCriteria', row => { row.roles[0].levels[0].criteria = ''; }],
    ['invalidCriteria', row => { row.roles[0].levels[0].criteria = 'x'.repeat(501); }],
    ['invalidRoleShape', row => { row.roles[0].levels[0].candidateId = 'foreign'; }],
    ['invalidTarget', row => { delete row.roles[0].levels[0].effort; }],
    ['invalidTarget', row => { row.roles[0].levels[0].effort = 'default'; }],
    ['invalidTarget', row => { row.roles[0].levels[0].model = ' '; }],
    ['invalidTarget', row => { row.roles[0].levels[0].provider = 'p'.repeat(201); }]
  ]) {
    const ui = copy(base); change(ui.configs[0]);
    assert.throws(() => normalizeConfigSets(ui), { code: 'INVALID_CONFIG' });
    const h = harness(context, base);
    h.editor.edit(change); assert.equal(h.state().roleIssue.key, reason); assert.equal(h.timers.size, 0);
    assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0);
    ui.activeConfigId = 'b';
    const invalid = harness(context, ui);
    assert.equal(invalid.state().invalidSource, true); assert.equal(invalid.state().roleIssue.key, reason);
    assert.ok(text(settings(invalid)).includes(t(reason))); assert.doesNotMatch(text(settings(invalid)), /private/);
    assert.equal(await invalid.editor.renameConfig('No'), false); assert.equal(invalid.mutations.length, 0);
  }
});

test('32 roles and 8 levels are inclusive caps; exact selections remain visible without a catalog', context => {
  const ui = collection(), row = ui.configs[0];
  row.roles = Array.from({ length: 32 }, (_, i) => role('r-' + i, 'R' + i));
  row.roles[0].levels.push(...Array.from({ length: 6 }, (_, i) => level('Tier ' + i)));
  const h = harness(context, ui);
  h.catalog.publish({ status: 'error', groups: [], failures: [] });
  assert.equal(h.state().invalidSource, false); normalizeConfigSets(ui);
  for (const dictionary of Object.values(plugin.dictionaries)) {
    const nodes = settings(h, key => dictionary[key]);
    assert.ok(nodes.includes(dictionary.roles)); assert.equal(nodes.filter(node => node?.props?.['data-role-id']).length, 32);
    const first = flatten(roleRow(nodes, 'r-0'));
    for (const label of ['R0', 'L1', 'L8', 'p / mini / ' + dictionary.noEffortLabel, 'p / full / high']) assert.ok(first.includes(label));
  }
  assert.equal(button(settings(h), 'addRole').props.disabled, true); click(h, 'addRole');
  roleRow(settings(h), 'r-0').props.onClick();
  assert.equal(button(settings(h), 'addLevel').props.disabled, true); click(h, 'addLevel');
  assert.equal(byLabel(settings(h), 'chooseModel', 8).props.value, plugin.modelKey(quick));
  assert.equal(byLabel(settings(h), 'effort', 8).props.value, 'null');
  assert.equal(byLabel(settings(h), 'chooseModel', 8).props.disabled, true);
  assert.equal(h.state().dirty, false); assert.equal(h.timers.size, 0);
});

test('reverse links open the referenced role; removing an overlapping option cannot orphan a default or level', async context => {
  const ui = collection(); ui.configs[0].manualModels = [quick];
  const h = harness(context, ui); click(h, 'modelUsage');
  const link = settings(h).find(node => node?.type === 'button' && node.props.children.includes('Review · L2 · Complex'));
  link.props.onClick(); assert.equal(byLabel(settings(h), 'chooseModel', 2).props.value, plugin.modelKey(deep));
  assert.equal(settings(h).find(node => node?.props?.['aria-current'])?.props['aria-label'], 'L2');
  click(h, 'back'); assert.equal(h.ui.getSnapshot().view, 'usage'); click(h, 'remove');
  const stale = button(settings(h), 'confirmDeleteConfig'); click(h, 'cancelDeleteConfig'); stale.props.onClick();
  assert.equal(h.state().dirty, false);
  click(h, 'remove'); click(h, 'confirmDeleteConfig'); await h.flush();
  assert.deepEqual(h.saved().configs[0], { ...ui.configs[0], manualModels: [] });
  assert.deepEqual(h.saved().configs[1], ui.configs[1]);
});

test('a last-level reference identifies L8, not the first match, and Back returns to usage', context => {
  const ui = collection();
  ui.configs[0].roles[0].levels.push(...Array.from({ length: 6 }, (_, index) => level('Tier ' + (index + 3), deep)));
  const h = harness(context, ui); click(h, 'modelUsage');
  const link = settings(h).find(node => node?.type === 'button' && node.props.children.includes('Review · L8 · Tier 8'));
  link.props.onClick();
  const marked = settings(h).filter(node => node?.props?.['aria-current']);
  assert.deepEqual(marked.map(node => node.props['aria-label']), ['L8']);
  assert.equal(marked[0].props.tabIndex, -1); assert.ok(marked[0].props.ref);
  byLabel(settings(h), 'removeLevel', 8).props.onClick(); click(h, 'cancelDeleteConfig');
  assert.equal(settings(h).find(node => node?.props?.['aria-current']).props['aria-label'], 'L8');
  click(h, 'back'); assert.equal(h.ui.getSnapshot().view, 'usage');
  assert.equal(h.mutations.length, 0); assert.equal(h.timers.size, 0);
});

test('stale role callbacks, same-revision write restrictions and conflicting updates cannot retarget a preset', async context => {
  const h = harness(context), main = settings(h);
  roleRow(main).props.onClick(); const old = settings(h);
  for (const id of ['b', 'a']) {
    assert.equal(await h.editor.switchConfig(id), true);
    button(main, 'addRole').props.onClick(); button(old, 'addLevel').props.onClick();
    byLabel(old, 'roleName').props.onCompositionStart();
    byLabel(old, 'chooseModel', 2).props.onChange({ target: { value: plugin.modelKey(quick) } });
    assert.equal(h.editor.composing, false); assert.deepEqual(copy(h.state().draft.roles), [role()]);
    assert.equal(h.timers.size, 0);
  }
  const current = settings(h);
  h.change({ writable: false }, false);
  byLabel(current, 'roleName').props.onChange({ target: { value: 'No write' } });
  assert.equal(h.state().dirty, false);
  h.change({ writable: false });
  for (const key of ['roleName', 'roleDescription', 'roleHandoff']) assert.equal(byLabel(settings(h), key).props.disabled, true);
  assert.equal(button(settings(h), 'removeRole').props.disabled, true);
  h.change({ writable: true }); fill(h, 'roleName', 'Pending'); assert.equal(h.timers.size, 1);
  h.change({ revision: 4 }); assert.equal(h.state().error, t('conflict'));
  assert.deepEqual(copy(h.state().draft.roles), [role()]); assert.equal(h.timers.size, 0); assert.equal(h.mutations.length, 2);
});

test('an altered inactive recommendation never acknowledges the requested write, raw or effective', async context => {
  for (const raw of [false, true]) {
    const h = harness(context);
    h.mutate = (request, revision) => {
      const actual = copy(request); Object.assign(actual.configs[1].roles[0].levels[0], deep);
      h.change({ revision: revision + 1, user: { ui: raw ? actual : request }, value: { ui: actual } });
      return { ok: true };
    };
    roleRow(settings(h)).props.onClick(); fill(h, 'roleName', 'Pending'); await h.flush();
    assert.equal(h.state().saved, false); assert.equal(h.state().receiptUnverified, raw); assert.equal(h.state().savedButNotLive, !raw);
    assert.equal(await h.editor.switchConfig('b'), false); assert.equal(await h.editor.save(), false);
    assert.equal(h.mutations.length, 1); assert.equal(h.timers.size, 0);
  }
});
