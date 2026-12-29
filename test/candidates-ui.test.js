import { normalizeConfigSets, toDirectConfig } from '../src/config.js';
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
vm.runInNewContext(source, { setTimeout, clearTimeout, window: { __ModuleLoader__: { load: value => { definition = value; } }, confirm: () => true } });
const plugin = definition.factory(() => React);
const copy = value => JSON.parse(JSON.stringify(value));
const t = key => plugin.dictionaries.en[key] ?? key;
const brief = { provider: 'p', model: 'm1', effort: 'brief' };
const deep = { ...brief, effort: 'deep' };
const other = { provider: 'p', model: 'm2', effort: 'deep' };
const plain = { provider: 'p', model: 'plain', effort: null };
const note = { provider: 'p', model: 'm1', description: 'Shared note' };
const key = row => JSON.stringify([row.provider, row.model, row.effort]);
const role = (id, target) => ({ id, name: id, levels: [{ name: 'Routine', criteria: 'Small work', ...target }, { name: 'Heavy', criteria: 'Large work', ...deep }] });
const collection = () => ({ schemaVersion: 7, enabled: false, activeConfigId: 'a', limits: copy(plugin.emptyDraft().limits),
  configs: [{ id: 'a', name: 'Alpha', defaultModel: { ...brief }, manualModels: [{ ...brief }, { ...other }], roles: [role('Plan', brief), role('Build', brief)] },
    { id: 'b', name: 'Beta', defaultModel: { ...deep }, roles: [role('Build', brief)] }], capabilities: [{ ...note }] });
const legacy = () => ({ schemaVersion: 6, enabled: true, activeConfigId: 'a', configs: [
  { id: 'a', name: 'Alpha', candidates: [{ id: 'fast', name: 'Fast edit', ...brief, description: 'Small edits' },
    { id: 'deep', name: 'Deep work', ...deep, description: 'Detailed analysis' }, { id: 'saved', name: 'Manual', ...plain }],
    defaultCandidateId: 'fast', roles: [{ id: 'Plan', name: 'Plan', levels: [{ name: 'Heavy', criteria: 'Large work', candidateId: 'deep' }] }] },
  { id: 'b', name: 'Beta', candidates: [{ id: 'fast', name: 'Duplicate id', ...brief, description: '<b>not instructions</b>' }], defaultCandidateId: 'fast' }
] });
const nativeCatalog = () => ({ groups: [{ id: 'p', models: [
  { id: 'm1', reasoning: { efforts: [{ id: 'brief', name: 'Brief' }, { id: 'deep', name: 'Deep' }], defaultEffort: 'brief' } },
  { id: 'm2', reasoning: { efforts: [{ id: 'deep', name: 'Deep' }, { id: 'max', name: 'Maximum' }], defaultEffort: 'deep' } },
  { id: 'plain' }
] }], failures: [] });
function harness(context, value = { ui: collection() }) {
  let snapshot = { status: 'ready', writable: true, revision: 7, user: copy(value), value: copy(value) };
  const listeners = new Set(), mutations = [], catalogCalls = [];
  let response = nativeCatalog(), effective;
  const notify = () => { for (const fn of listeners) fn(); };
  const ctx = {
    configForms: {
      get: () => ({ getSnapshot: () => snapshot, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); } }),
      describe: () => ({ async load() {} })
    },
    remote: {
      models: { catalog(...args) { catalogCalls.push(args); return Promise.resolve({ ok: true, value: response }); } },
      settings: { async mutate(ns, ops, revision) {
        mutations.push({ ns, ops: copy(ops), revision });
        const user = { ...copy(snapshot.user), ui: copy(ops[0].value) };
        snapshot = { ...snapshot, revision: revision + 1, user, value: effective ? { ui: effective(copy(user.ui)) } : copy(user) };
        notify(); return { ok: true };
      } }
    }
  };
  const editor = new plugin.RouterEditor(ctx, t), catalog = new plugin.ModelCatalog(ctx);
  context.after(() => { editor.dispose(); catalog.dispose(); });
  return { editor, catalog, ctx, mutations, catalogCalls, current: () => copy(snapshot),
    response(value) { response = value; }, effective(fn) { effective = fn; },
    change(value) { snapshot = { ...snapshot, ...value }; notify(); },
    dispose() { editor.dispose(); catalog.dispose(); }
  };
}
function flatten(node) {
  if (node === null || node === undefined || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node !== 'object') return [node];
  if (typeof node.type === 'function') return flatten(node.type(node.props));
  return [node, ...flatten(node.props?.children)];
}
// Same expansion as flatten(), but every node keeps its rendered ancestors so container
// rules can be checked against the element that actually holds the node.
function chain(node, parents = []) {
  if (node === null || node === undefined || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(item => chain(item, parents));
  if (typeof node !== 'object') return [];
  if (typeof node.type === 'function') return chain(node.type(node.props), parents);
  return [{ node, parents }, ...chain(node.props?.children, [...parents, node])];
}
// The host mounts the settings.section component (RouterSettings). RouterView keeps the active
// page and the opened row between renders, so navigation replaces the old stateful panel renderer.
const viewOf = h => (h.ui ??= new plugin.RouterView());
const settings = (h, translate = t) => flatten(plugin.RouterSettings({ editor: h.editor, catalog: h.catalog, ui: viewOf(h), t: translate }));
const control = (nodes, name) => nodes.find(node => node?.type === 'select' && node.props['aria-label'] === t(name));
const findButton = (nodes, name) => nodes.find(node => node?.type === 'button' && node.props.children.includes(t(name)));
const rowsOf = (nodes, key) => nodes.filter(node => node?.props && Object.hasOwn(node.props, key));
const enableSwitch = nodes => nodes.find(node => node?.type === 'button' && node.props.role === 'switch');
const hasText = (nodes, text) => nodes.some(node => typeof node === 'string' && node.includes(text));
const field = (h, name) => control(settings(h), name);
const button = (h, name) => findButton(settings(h), name);
const click = (h, name) => button(h, name).props.onClick();
const change = (node, value) => node.props.onChange({ target: { value } });
const choose = (h, target) => change(field(h, 'chooseModel'), plugin.modelKey(target));
const effort = (h, value) => change(field(h, 'effort'), plugin.effortKey(value));
const usage = (h, target) => flatten(settings(h).find(node => node?.props?.['data-usage-target'] === key(target)));
const area = h => settings(h).find(node => node?.type === 'textarea');
const state = h => h.editor.getSnapshot();

test('both languages expose responsive native controls and honest capability boundaries', context => {
  const h = harness(context);
  for (const language of ['zh', 'en']) {
    const dictionary = plugin.dictionaries[language], translate = key => dictionary[key] ?? key;
    h.ui = new plugin.RouterView();
    const roots = [];
    const render = () => { const tree = plugin.RouterSettings({ editor: h.editor, catalog: h.catalog, ui: h.ui, t: translate }); roots.push(tree); return flatten(tree); };
    const nodes = render();
    for (const key of ['title', 'authority', 'executionEvidence']) assert.ok(nodes.includes(dictionary[key]), key);
    for (const name of ['defaultModel', 'modelUsage', 'capabilities', 'roles', 'chooseModel', 'effort']) assert.ok(nodes.includes(dictionary[name]), name);
    assert.equal(nodes.some(node => node?.type === 'details'), false);
    assert.doesNotMatch(Object.values(dictionary).join(' '), /星标|档案|candidate|model profile/i);
    h.ui.go('capabilities');
    const editor = render();
    for (const name of ['description', 'descriptionHelp', 'chooseModel']) assert.ok(editor.includes(dictionary[name]), name);
    h.ui.go('usage'); const uses = render();
    assert.ok(uses.includes(dictionary.replace)); assert.ok(uses.includes(dictionary.addManual));
    h.ui.go('advanced');
    const advanced = render();
    assert.ok(advanced.some(node => node?.props?.['data-router-view'] === 'advanced'));
    assert.ok(advanced.includes(dictionary.advanced)); assert.ok(advanced.includes(dictionary.authority)); assert.ok(advanced.includes(dictionary.limits));
    assert.equal(rowsOf(advanced, 'data-pool-candidate').length, 0);
    assert.equal(advanced.filter(node => node?.type === 'input').length, 2);
    for (const key of ['maxActivePerModel', 'metadataTimeoutMs'])
      assert.equal(advanced.filter(node => node?.type === 'input' && node.props['aria-label'] === dictionary[key]).length, 1, key);
    // Responsive native controls: sizing and overflow rules live in the one shared sheet, never inline.
    const all = [...nodes, ...editor, ...uses, ...advanced];
    const css = nodes.find(node => typeof node === 'string' && node.includes('.dr-root'));
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(match => ({ selector: match[1], body: match[2] }));
    // Only the base rule of a class counts; :hover/:disabled variants never replace the declared size.
    const rule = name => rules.filter(row => row.selector.split(',').some(part => part.trim().split(/\s+/).pop() === '.' + name)).map(row => row.body).join(';');
    const mentions = name => rules.some(row => row.selector.split(',').some(part => new RegExp('\\.' + name + '(?![-\\w])').test(part)));
    assert.equal(all.some(node => node?.props?.style !== undefined), false);
    const buttons = all.filter(node => node?.type === 'button');
    assert.ok(buttons.length > 0);
    for (const node of buttons) {
      const names = String(node.props.className ?? '').split(' ').filter(Boolean);
      assert.ok(names.length > 0, 'every button is styled by the shared sheet');
      for (const name of names) assert.ok(mentions(name), name);
      assert.notEqual(rule(names[0]), '', names[0]);
    }
    const controls = all.filter(node => ['input', 'select', 'textarea'].includes(node?.type));
    assert.ok(controls.length > 0);
    for (const node of controls) assert.ok(String(node.props.className ?? '').split(' ').includes('dr-input'), node.type);
    for (const [name, size] of [['dr-btn', 'min-height: 32px'], ['dr-btn-sm', 'min-height: 28px'], ['dr-back', 'min-height: 28px'],
      ['dr-chip', 'min-height: 30px'], ['dr-switch', 'height: 24px'], ['dr-input', 'min-height: 34px'], ['dr-textarea', 'min-height: 84px']])
      assert.ok(rule(name).includes(size), name + ' → ' + size);
    // The old fieldset/section min-width guard: every panel is itself min-width:0 or inside a min-width:0 container.
    const containers = roots.flatMap(tree => chain(tree)).filter(entry => ['fieldset', 'section'].includes(entry.node.type));
    assert.ok(containers.length > 0); assert.equal(all.some(node => node?.type === 'fieldset'), false);
    for (const { node, parents } of containers) {
      const own = String(node.props.className ?? '').split(' ').filter(Boolean);
      for (const name of own) assert.ok(mentions(name), name);
      assert.notEqual(rule(own[0]), '', own[0]);
      const names = [node, ...parents].flatMap(item => String(item.props?.className ?? '').split(' ').filter(Boolean));
      assert.ok(names.some(name => rule(name).includes('min-width: 0')), node.props.className);
    }
    for (const name of ['dr-root', 'dr-page', 'dr-head', 'dr-sec', 'dr-sub-head', 'dr-field', 'dr-card', 'dr-chips', 'dr-input', 'dr-status-text'])
      assert.ok(rule(name).includes('min-width: 0'), name);
    assert.doesNotMatch(css, /#[a-f0-9]{3,8}|rgba?\(/i);
    if (language === 'zh') { assert.match(dictionary.authority, /仅传文本，不转发图片/); assert.match(dictionary.executionEvidence, /保存或列出.*不会执行.*不能证明.*实际路由.*router_status/); }
    else { assert.match(dictionary.authority, /text-only.*does not forward images/); assert.match(dictionary.executionEvidence, /Saving or listing.*does not execute.*prove actual child routing.*router_status/); }
  }
  assert.equal(h.mutations.length, 0); h.dispose();
});

test('v6 opens in memory only; one CAS upgrades every preset and leaves all original notes intact', async context => {
  const ui = legacy(), h = harness(context, { ui, auditFile: 'keep' });
  const before = h.current(), converted = toDirectConfig(ui);
  assert.equal(state(h).migrationPending, true); assert.ok(settings(h).includes(t('migrationPending')));
  assert.deepEqual(copy(state(h).draft.defaultModel), brief); assert.deepEqual(copy(state(h).draft.manualModels), [plain]);
  assert.deepEqual(copy(state(h).draft.roles[0].levels[0]), { name: 'Heavy', criteria: 'Large work', ...deep });
  assert.equal(state(h).draft.capabilities[0].description, '');
  assert.equal(state(h).draft.capabilities[0].sources.length, 3);
  assert.equal(Object.hasOwn(state(h).draft, 'candidates'), false);
  await h.catalog.load(); choose(h, brief); // re-selecting the existing value is not a migration request
  click(h, 'capabilities'); const nodes = settings(h);
  assert.ok(nodes.includes(t('sourceConflict'))); assert.ok(nodes.includes(t('differentNotes')));
  assert.ok(nodes.includes(t('migrationPending'))); assert.equal(area(h).props.value, '');
  const sources = flatten(rowsOf(nodes, 'data-archived-sources')[0]);
  for (const original of ['Small edits', 'Detailed analysis', '<b>not instructions</b>']) assert.ok(sources.includes(original));
  assert.equal(sources.some(node => node?.props?.dangerouslySetInnerHTML || ['textarea', 'input', 'select'].includes(node?.type)), false);
  assert.equal(state(h).dirty, false); assert.equal(await h.editor.save(), false);
  assert.deepEqual(h.current(), before); assert.equal(h.mutations.length, 0);
  change(area(h), 'General editing'); assert.equal(await h.editor.save(), true);
  const saved = h.current().user.ui;
  assert.deepEqual(h.mutations, [{ ns: 'delegation-router', ops: [{ op: 'set', path: ['ui'], value: saved }], revision: 7 }]);
  assert.deepEqual(saved.configs, converted.configs); assert.equal(saved.schemaVersion, 7);
  assert.deepEqual(saved.capabilities, [{ ...converted.capabilities[0], description: 'General editing' }, converted.capabilities[1]]);
  assert.equal(h.current().user.auditFile, 'keep'); assert.equal(state(h).migrationPending, false);
  assert.equal(settings(h).includes(t('sourceConflict')), false); assert.ok(settings(h).includes('Detailed analysis'));
  change(area(h), ''); assert.equal(await h.editor.save(), true);
  assert.deepEqual(h.current().user.ui.capabilities, converted.capabilities);
  assert.equal(await h.editor.deleteConfig('b', true), true);
  assert.deepEqual(h.current().user.ui.capabilities, converted.capabilities, 'removing a preset cannot remove archived notes');
});

test('archives cannot be forged, dropped, rekeyed or acknowledged after an effective override', async context => {
  for (const mutate of [rows => rows.pop(), rows => delete rows[0].sources, rows => rows[0].sources.reverse(),
    rows => { rows[0].model = 'changed'; }, rows => { rows[0].sources[0].name = 'other'; }]) {
    const h = harness(context, { ui: legacy() });
    h.editor.edit(next => mutate(next.capabilities));
    assert.equal(h.editor.draftComplete(), false); assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0);
  }
  const h = harness(context, { ui: legacy() });
  h.effective(ui => { ui.capabilities[0].sources.pop(); return ui; });
  assert.equal(await h.editor.renameConfig('Renamed'), false);
  assert.equal(state(h).savedButNotLive, true); assert.equal(state(h).receiptUnverified, false);
  assert.equal(await h.editor.switchConfig('b'), false); assert.equal(h.mutations.length, 1);
});

test('unknown versions, policy coexistence and malformed raw or effective documents are read-only, including inactive rows', async context => {
  const bad = [null, {}, ...[0, 1, 2, 3, 4, 5, 8, 99].map(schemaVersion => ({ ...legacy(), schemaVersion }))];
  for (const mutate of [ui => { ui.teams = {}; }, ui => { ui.configs[1].candidates = []; }, ui => { ui.configs[1].defaultModel.effort = 'default'; },
    ui => { ui.limits.unknown = 2; }, ui => { ui.configs[1].roles[0].levels[0].candidateId = 'old'; }, ui => ui.capabilities.push({ ...note }),
    ui => { ui.capabilities[0].description = 'x'.repeat(1001); }, ui => { ui.capabilities[0].sources = [{ secret: 'DO-NOT-PRINT' }]; }]) {
    const ui = collection(); mutate(ui); bad.push(ui);
  }
  for (const mutate of [ui => { ui.configs[1].candidates[0].unexpected = 'DO-NOT-PRINT'; }, ui => { ui.configs[0].roles[0].levels[0].candidateId = 'outside'; },
    ui => { ui.configs[1].defaultCandidateId = 'missing'; }, ui => { ui.configs[1].candidates.push(ui.configs[1].candidates[0]); }]) {
    const ui = legacy(); mutate(ui); bad.push(ui);
  }
  for (const value of [{ policy: {} }, { policy: {}, ui: collection() }, ...bad.map(ui => ({ ui }))]) {
    const h = harness(context, value), before = h.current();
    for (const effective of [value, { ui: collection() }]) {
      h.change({ value: effective });
      const nodes = settings(h);
      assert.equal(state(h).invalidSource, true); assert.ok(hasText(nodes, t('invalidSource')));
      if (Number.isInteger(value.ui?.schemaVersion)) assert.ok(hasText(nodes, 'ui.schemaVersion: ' + value.ui.schemaVersion));
      assert.equal(nodes.some(node => ['input', 'select', 'textarea', 'pre'].includes(node?.type)), false);
      assert.equal(enableSwitch(nodes).props.disabled, true); assert.equal(button(h, 'addRole'), undefined);
      // Do not serialize the test renderer's retained component services
      // (notably the host form itself); inspect rendered text and attributes.
      const rendered = nodes.map(node => typeof node === 'object' ? { ...node.props, children: undefined } : node);
      assert.doesNotMatch(JSON.stringify([rendered, state(h)]), /DO-NOT-PRINT/);
      assert.equal(h.editor.addManual(plain), false); assert.equal(h.editor.edit(next => { next.enabled = true; }), false);
      assert.equal(await h.editor.save(), false); assert.equal(await h.editor.renameConfig('Never'), false);
      assert.equal(h.mutations.length, 0); assert.deepEqual(h.current().user, before.user);
    }
  }
});

test('cross-realm validation rejects non-data properties without calling getters or coercing invalid efforts to null', context => {
  let calls = 0;
  for (const mutate of [row => { row.extra = undefined; }, row => { row.effort = NaN; },
    row => Object.defineProperty(row, 'model', { get() { calls++; return 'm1'; } }), row => Object.defineProperty(row, 'hidden', { value: 2 }),
    row => { row[Symbol('hidden')] = 1; }, row => { row.toJSON = () => { calls++; return brief; }; }]) {
    const ui = collection(), h = harness(context); mutate(ui.configs[1].defaultModel);
    h.change({ user: { ui } }); assert.equal(state(h).invalidSource, true); assert.equal(h.editor.addRole(), false);
  }
  assert.equal(calls, 0);
});

test('a different but valid overlaid collection cannot silently overwrite existing inactive presets during migration', async context => {
  const h = harness(context, { ui: legacy() }), overlay = legacy();
  overlay.configs[1].name = 'Changed by another layer'; h.change({ value: { ui: overlay } });
  assert.equal(state(h).invalidSource, true); assert.ok(settings(h).includes(t('layerMismatch')));
  assert.equal(await h.editor.switchConfig('b'), false); assert.equal(h.mutations.length, 0);
  const replacement = collection(); h.change({ revision: 8, user: { ui: replacement }, value: { ui: replacement } });
  await h.editor.reload(); assert.equal(state(h).invalidSource, false);
  click(h, 'capabilities'); change(area(h), 'New note'); assert.equal(await h.editor.save(), true);
  assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].revision, 8);
  assert.deepEqual(h.current().user.ui, { ...replacement, capabilities: [{ ...note, description: 'New note' }] });
});

test('invalid hidden or effective updates fence edits and IME; newer host revisions discard the old draft', async context => {
  for (const hidden of [false, true]) for (const bumped of [false, true]) {
    const h = harness(context); await h.catalog.load();
    click(h, 'capabilities'); const old = area(h); change(old, 'retain dirty draft');
    const draft = copy(state(h).draft), broken = { ui: { schemaVersion: 0 } };
    h.change({ revision: bumped ? 8 : 7, user: broken, value: hidden ? h.current().value : broken });
    assert.equal(state(h).invalidSource, true);
    if (bumped) {
      assert.equal(state(h).dirty, false); assert.equal(state(h).error, t('conflict'));
      assert.doesNotMatch(JSON.stringify(state(h)), /retain dirty draft/);
    } else { assert.equal(state(h).dirty, true); assert.deepEqual(copy(state(h).draft), draft); }
    const before = copy(state(h).draft); old.props.onCompositionStart(); change(old, 'stale');
    assert.equal(h.editor.composing, false); assert.deepEqual(copy(state(h).draft), before);
    assert.equal(await h.editor.save(), false); await h.editor.resetConnection(); await h.editor.reload();
    assert.equal(state(h).invalidSource, true); assert.equal(h.mutations.length, 0);
  }
});

test('receipt normalization fills only schema defaults, never repairs a broken document or equates v6 with migrated v7', () => {
  const base = { schemaVersion: 7, activeConfigId: 'a', configs: [{ id: 'a', name: ' Alpha ', defaultModel: brief }] };
  assert.deepEqual(copy(plugin.normalizeAckUi(base)), { ...base, enabled: false, limits: copy(plugin.emptyDraft().limits), capabilities: [],
    configs: [{ ...base.configs[0], name: 'Alpha' }] });
  assert.notDeepEqual(copy(plugin.normalizeAckUi(legacy())), copy(plugin.normalizeAckUi(toDirectConfig(legacy()))));
  for (const value of [null, {}, { schemaVersion: 3 }, { ...base, extra: [] }, { ...base, capabilities: [{ model: 'm1', provider: 'p' }] }]) {
    assert.deepEqual(copy(plugin.normalizeAckUi(value)), value);
  }
});

test('fresh configuration starts empty, never infers a default from DSH or a manual option, and cannot enable without one', async context => {
  const h = harness(context, {}), before = h.current();
  assert.deepEqual(copy(state(h).draft), copy(plugin.emptyDraft()));
  assert.equal(enableSwitch(settings(h)).props['aria-checked'], false); assert.equal(button(h, 'clearDefault'), undefined);
  assert.equal(button(h, 'addRole').props.disabled, false); assert.equal(field(h, 'chooseModel').props.disabled, true);
  const response = nativeCatalog(); response.default = { provider: 'global-provider', model: 'global-model', reasoningEffort: 'deep' };
  h.response(response); await h.catalog.load(); assert.deepEqual(h.catalogCalls, [[]]);
  assert.deepEqual(copy(state(h).draft), copy(plugin.emptyDraft())); assert.doesNotMatch(JSON.stringify(settings(h)), /global-provider|global-model/);
  change(field(h, 'chooseModel'), 'forged'); assert.equal(state(h).dirty, false);
  assert.equal(h.editor.addManual(brief), true); enableSwitch(settings(h)).props.onClick();
  assert.equal(plugin.validDraft(state(h).draft), false); assert.ok(hasText(settings(h), t('incompleteDefault')));
  const defaultPicker = flatten(rowsOf(settings(h), 'data-default-model')[0]);
  assert.ok(defaultPicker.includes(t('incompleteDefault'))); assert.equal(defaultPicker.includes(t('invalidTarget')), false);
  assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0); assert.deepEqual(h.current(), before);
  choose(h, deep); effort(h, 'deep'); assert.equal(await h.editor.save(), true);
  assert.equal(h.current().user.ui.enabled, true); assert.deepEqual(h.current().user.ui.configs[0].defaultModel, deep);
  assert.deepEqual(h.current().user.ui.configs[0].manualModels, [brief]);
  assert.equal(button(h, 'clearDefault'), undefined); enableSwitch(settings(h)).props.onClick(); click(h, 'clearDefault');
  assert.equal(await h.editor.save(), true); assert.equal(h.current().user.ui.configs[0].defaultModel, undefined);
  assert.deepEqual(h.current().user.ui.configs[0].manualModels, [brief]);
});

test('native selection uses only verified effort metadata, including exact no-reasoning and unavailable defaults', async context => {
  const h = harness(context); const response = nativeCatalog();
  response.groups[0].models.push({ id: 'custom', reasoning: { efforts: [{ id: 'real', name: 'Real' }] } });
  h.response(response); await h.catalog.load();
  choose(h, other); assert.deepEqual(copy(state(h).draft.defaultModel), other);
  choose(h, brief); assert.deepEqual(copy(state(h).draft.defaultModel), brief);
  choose(h, plain); assert.deepEqual(copy(state(h).draft.defaultModel), plain); assert.ok(settings(h).includes(t('noReasoning')));
  choose(h, { provider: 'p', model: 'custom' }); assert.equal(state(h).draft.defaultModel.effort, '');
  assert.ok(settings(h).includes(t('effortRequired'))); assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0);
  const picker = field(h, 'effort');
  assert.deepEqual(flatten(picker).filter(node => node?.type === 'option').map(node => node.props.value), ['', JSON.stringify('real')]);
  const before = copy(state(h)); effort(h, 'default'); effort(h, null); assert.deepEqual(copy(state(h)), before);
  effort(h, 'real'); assert.equal(await h.editor.save(), true);
  const expected = collection(); expected.configs[0].defaultModel = { provider: 'p', model: 'custom', effort: 'real' };
  assert.deepEqual(h.current().user.ui, expected);
});

test('custom and null values remain visible after catalog changes but cannot be newly selected', async context => {
  for (const savedEffort of ['custom', null]) {
    const ui = collection(); ui.configs[0].defaultModel.effort = savedEffort;
    const h = harness(context, { ui }), before = copy(state(h)); await h.catalog.load();
    const picker = field(h, 'effort');
    const saved = flatten(picker).find(node => node?.type === 'option' && node.props.value === JSON.stringify(savedEffort));
    assert.equal(saved.props.disabled, true); effort(h, savedEffort); assert.deepEqual(copy(state(h)), before);
    h.response({ groups: [], failures: [] }); await h.catalog.load();
    change(picker, plugin.effortKey('brief')); assert.equal(settings(h).includes(t('noReasoning')), false);
    assert.ok(settings(h).includes(t('catalogMissing'))); assert.deepEqual(copy(state(h)), before);
    click(h, 'capabilities'); change(area(h), 'Edited offline'); assert.equal(await h.editor.save(), true);
    assert.equal(h.current().user.ui.configs[0].defaultModel.effort, savedEffort);
  }
});

test('noncanonical native IDs cannot enter the default, effort or global capability pickers', async context => {
  const h = harness(context), response = nativeCatalog();
  const bad = [' padded', 'padded ', 'x'.repeat(201), 'tab\there'];
  const group = response.groups[0];
  for (const id of bad) {
    response.groups.push({ id, models: [{ id: 'bad-provider' }] });
    group.models.push({ id }); group.models[0].reasoning.efforts.push({ id });
  }
  group.models.push({ id: 'only-invalid', reasoning: { efforts: bad.map(id => ({ id })) } });
  h.response(response); assert.equal(await h.catalog.load(), true);
  const options = name => flatten(field(h, name)).filter(item => item?.type === 'option').map(item => item.props.value);
  const rejected = [...bad.flatMap(id => [{ provider: id, model: 'bad-provider' }, { provider: 'p', model: id }]), { provider: 'p', model: 'only-invalid' }];
  for (const row of rejected) {
    assert.equal(options('chooseModel').includes(plugin.modelKey(row)), false); choose(h, row);
  }
  for (const id of bad) { assert.equal(options('effort').includes(plugin.effortKey(id)), false); effort(h, id); }
  assert.equal(state(h).dirty, false); assert.deepEqual(copy(state(h).draft.defaultModel), brief);
  click(h, 'capabilities'); const offered = options('chooseModel');
  for (const row of rejected) assert.equal(offered.includes(plugin.modelKey(row)), false);
  assert.ok(offered.includes(plugin.modelKey(plain))); assert.equal(h.mutations.length, 0);
});

test('undoing new global and optional role notes leaves v6 unchanged, including original archived notes', async context => {
  const original = legacy(), h = harness(context, { ui: original }); await h.catalog.load();
  const baseline = copy(state(h).draft); click(h, 'capabilities');
  for (const target of [other, brief, plain]) {
    choose(h, target); change(area(h), 'Not final');
    assert.equal(state(h).autosaveQueued, true); assert.equal(state(h).dirty, true);
    change(area(h), '');
    assert.equal(state(h).dirty, false); assert.equal(state(h).autosaveQueued, false);
    assert.deepEqual(copy(state(h).draft), baseline);
  }
  click(h, 'back'); rowsOf(settings(h), 'data-role-id')[0].props.onClick();
  for (const label of ['roleDescription', 'roleHandoff']) {
    const input = () => settings(h).find(node => node?.props?.['aria-label'] === t(label));
    change(input(), 'New text'); assert.equal(state(h).autosaveQueued, true);
    change(input(), ''); assert.equal(state(h).autosaveQueued, false);
    assert.equal(state(h).dirty, false); assert.deepEqual(copy(state(h).draft), baseline);
  }
  assert.equal(state(h).migrationPending, true); assert.equal(await h.editor.save(), false);
  assert.deepEqual(h.current().user.ui, original); assert.equal(h.mutations.length, 0);
});

test('a full global library prevents additions but can edit historical notes without dropping sources', async context => {
  const ui = copy(toDirectConfig(legacy()));
  while (ui.capabilities.length < 4096) ui.capabilities.push({ provider: 'past', model: 'm' + ui.capabilities.length, description: '' });
  const h = harness(context, { ui }); await h.catalog.load(); click(h, 'capabilities');
  choose(h, other); const blocked = area(h);
  assert.equal(blocked.props.disabled, true); assert.ok(settings(h).includes(t('capabilityLimit')));
  change(blocked, 'overflow'); assert.equal(state(h).dirty, false); assert.equal(state(h).autosaveQueued, false);
  choose(h, brief); assert.equal(area(h).props.disabled, false);
  change(area(h), 'Merged text'); assert.equal(state(h).autosaveQueued, true);
  assert.equal(await h.editor.save(), true);
  const saved = h.current().user.ui.capabilities;
  assert.equal(saved.length, 4096); assert.deepEqual(saved[0], { ...ui.capabilities[0], description: 'Merged text' });
  assert.deepEqual(saved.slice(1), ui.capabilities.slice(1));
});

test('global capability editing keys by provider and model, not effort, respects IME and reaches inactive presets', async context => {
  const h = harness(context), response = nativeCatalog();
  response.groups.push({ id: 'another', models: [{ id: 'm1' }] });
  h.response(response); await h.catalog.load(); click(h, 'capabilities');
  const picker = field(h, 'chooseModel');
  const options = flatten(picker).filter(node => node?.type === 'option').map(node => node.props.value);
  assert.deepEqual(options, [brief, other, plain, { provider: 'another', model: 'm1' }].map(plugin.modelKey));
  assert.ok(hasText(settings(h), 'Alpha · Beta')); assert.equal(area(h).props.maxLength, 1000);
  const old = area(h); old.props.onCompositionStart(); change(old, '适合审阅');
  assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0); old.props.onCompositionEnd();
  assert.equal(await h.editor.save(), true); assert.equal(h.mutations.length, 1);
  assert.deepEqual(h.current().user.ui.configs, collection().configs);
  assert.deepEqual(h.current().user.ui.capabilities, [{ ...note, description: '适合审阅' }]);
  const second = { provider: 'another', model: 'm1' }; choose(h, second);
  assert.equal(area(h).props.value, ''); assert.ok(settings(h).includes(t('unused')));
  change(old, 'stale text'); assert.equal(state(h).dirty, false);
  for (const value of [' trailing ', 'unsafe\nline', 'x'.repeat(1001)]) {
    change(area(h), value); assert.equal(area(h).props['aria-invalid'], true);
    assert.ok(settings(h).includes(t('descriptionInvalid'))); assert.equal(await h.editor.save(), false);
  }
  change(area(h), 'x'.repeat(1000)); assert.equal(await h.editor.save(), true);
  assert.deepEqual(h.current().user.ui.capabilities[1], { ...second, description: 'x'.repeat(1000) });
  assert.equal(await h.editor.switchConfig('b'), true); click(h, 'back');
  assert.ok(settings(h).includes('适合审阅')); assert.equal(state(h).draft.defaultModel.effort, 'deep');
  assert.deepEqual(h.current().user.ui.configs, collection().configs);
});

test('usage lists exact references, replacement stages without writes, merges identical manual options and touches only this preset', async context => {
  const h = harness(context); await h.catalog.load(); const before = collection();
  click(h, 'modelUsage');
  assert.deepEqual(rowsOf(settings(h), 'data-usage-target').map(node => node.props['data-usage-target']), [brief, deep, other].map(key));
  const row = usage(h, brief);
  for (const text of [t('defaultBadge'), t('manual'), 'Plan · L1 · Routine', 'Build · L1 · Routine']) assert.ok(row.includes(text), text);
  assert.equal(row.includes('Plan · L2 · Heavy'), false); assert.equal(findButton(usage(h, deep), 'remove'), undefined);
  findButton(row, 'replace').props.onClick();
  assert.equal(button(h, 'confirmReplace').props.disabled, true);
  choose(h, other); assert.ok(settings(h).includes(t('manualMerge')));
  assert.deepEqual(copy(state(h).configSet), before); assert.equal(state(h).dirty, false); assert.equal(h.mutations.length, 0);
  click(h, 'confirmReplace'); assert.equal(state(h).dirty, true); assert.equal(h.mutations.length, 0);
  assert.equal(await h.editor.save(), true); assert.equal(h.mutations.length, 1);
  const expected = collection(); expected.configs[0] = { ...expected.configs[0], defaultModel: other, manualModels: [other], roles: [role('Plan', other), role('Build', other)] };
  assert.deepEqual(h.current().user.ui, expected); normalizeConfigSets(h.current().user.ui);
  assert.deepEqual(h.mutations[0].ops, [{ op: 'set', path: ['ui'], value: expected }]);
  assert.equal(h.mutations[0].revision, 7);
});

test('replacement cannot use stale confirmation after cancel, reset, edits, ABA, catalog failure or removed effort', async context => {
  for (const invalidate of [h => click(h, 'cancelDeleteConfig'), h => h.editor.resetConnection(),
    h => h.editor.edit(next => { next.limits.maxActivePerModel = 6; }),
    async h => { await h.editor.switchConfig('b'); await h.editor.switchConfig('a'); },
    async h => { h.response({ groups: [], failures: [{ id: 'p', message: 'offline' }] }); await h.catalog.load(); },
    async h => { const response = nativeCatalog(); delete response.groups[0].models[1].reasoning; h.response(response); await h.catalog.load(); }]) {
    const h = harness(context); await h.catalog.load(); click(h, 'modelUsage');
    findButton(usage(h, brief), 'replace').props.onClick(); choose(h, other); effort(h, 'max');
    const old = button(h, 'confirmReplace'); assert.equal(old.props.disabled, false);
    await invalidate(h); const before = copy(state(h)), count = h.mutations.length;
    old.props.onClick(); assert.deepEqual(copy(state(h)), before); assert.equal(h.mutations.length, count);
    const current = button(h, 'confirmReplace'); if (current) assert.equal(current.props.disabled, true);
    assert.deepEqual(copy(state(h).draft.defaultModel), brief);
  }
});

test('manual additions require explicit confirmation, deduplicate exact triples and can overlap a mapped effort', async context => {
  const h = harness(context); await h.catalog.load(); click(h, 'modelUsage'); click(h, 'addManual');
  assert.equal(button(h, 'confirmAdd').props.disabled, true);
  choose(h, brief); assert.ok(settings(h).includes(t('alreadyManual')));
  click(h, 'confirmAdd'); assert.equal(state(h).dirty, false); assert.equal(await h.editor.save(), false);
  effort(h, 'deep'); assert.equal(button(h, 'confirmAdd').props.disabled, false);
  const old = button(h, 'confirmAdd'); click(h, 'back'); old.props.onClick();
  assert.equal(state(h).dirty, false); assert.equal(h.mutations.length, 0);
  click(h, 'modelUsage'); click(h, 'addManual'); choose(h, deep); effort(h, 'deep'); click(h, 'confirmAdd');
  assert.equal(h.editor.addManual(deep), false); assert.equal(h.editor.addManual({ ...plain, effort: '' }), false);
  assert.equal(await h.editor.save(), true);
  const expected = collection(); expected.configs[0].manualModels.push(deep);
  assert.deepEqual(h.current().user.ui, expected);
  assert.equal(usage(h, deep).includes(t('manual')), true); assert.equal(usage(h, deep).includes('Build · L2 · Heavy'), true);
  assert.equal(rowsOf(settings(h), 'data-usage-target').length, 3);
});

test('the 128 manual target limit applies to the editor and controls, not to unique level/default targets', async context => {
  const ui = collection(); ui.configs[0].manualModels = Array.from({ length: 127 }, (_, i) => ({ ...plain, model: 'other-' + i }));
  const h = harness(context, { ui }); await h.catalog.load(); click(h, 'modelUsage');
  assert.equal(button(h, 'addManual').props.disabled, false); assert.equal(h.editor.addManual(other), true);
  assert.equal(button(h, 'addManual').props.disabled, true); assert.equal(h.editor.addManual(plain), false);
  click(h, 'addManual'); assert.equal(button(h, 'confirmAdd'), undefined);
  assert.equal(rowsOf(settings(h), 'data-usage-target').length, 130); assert.equal(await h.editor.save(), true);
  assert.equal(h.current().user.ui.configs[0].manualModels.length, 128);
  for (const mutate of [rows => rows.push(plain), rows => { rows[1] = rows[0]; }]) {
    const bad = h.current().user; mutate(bad.ui.configs[0].manualModels);
    const invalid = harness(context, bad); assert.equal(state(invalid).invalidSource, true); assert.equal(await invalid.editor.save(), false);
  }
});

test('a second usage action cannot be staged while the first edit waits for its save receipt', async context => {
  const h = harness(context); await h.catalog.load(); click(h, 'modelUsage');
  click(h, 'addManual'); choose(h, plain); click(h, 'confirmAdd');
  assert.equal(state(h).autosaveQueued, true);
  const check = () => {
    for (const label of ['addManual', 'replace', 'remove']) {
      assert.equal(button(h, label).props.disabled, true); click(h, label);
      assert.equal(rowsOf(settings(h), 'data-usage-action').length, 0);
    }
  };
  check(); const saving = h.editor.save(); assert.equal(state(h).saving, true); check();
  assert.equal(await saving, true); assert.equal(state(h).autosaveQueued, false);
  for (const label of ['addManual', 'replace', 'remove']) {
    assert.equal(button(h, label).props.disabled, false); click(h, label);
    assert.equal(rowsOf(settings(h), 'data-usage-action').length, 1); click(h, 'cancelDeleteConfig');
  }
  assert.equal(h.mutations.length, 1);
});

test('captured default controls cannot cross connection generations or overwrite a newer revision', async context => {
  const h = harness(context); await h.catalog.load();
  const model = field(h, 'chooseModel'), oldEffort = field(h, 'effort'), clear = button(h, 'clearDefault');
  choose(h, other); const before = copy(state(h).draft);
  const resetting = h.editor.resetConnection();
  change(model, plugin.modelKey(plain)); change(oldEffort, plugin.effortKey('deep')); clear.props.onClick();
  assert.deepEqual(copy(state(h).draft), before); await resetting;
  assert.equal(state(h).dirty, false); change(model, plugin.modelKey(plain)); assert.deepEqual(copy(state(h).draft.defaultModel), brief);
  choose(h, other); h.change({ revision: 8 }); assert.equal(state(h).error, t('conflict'));
  assert.deepEqual(copy(state(h).draft.defaultModel), brief); assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0);
});

test('preset deletion disarms on host revisions, reused IDs, active-row edits, reconnect and explicit cancellation', async context => {
  for (const scenario of ['revision', 'target', 'active', 'reset', 'cancel']) {
    const h = harness(context); click(h, 'managePresetOps'); click(h, 'deleteConfig');
    const old = button(h, 'confirmDeleteConfig'); assert.equal(old.props.disabled, false);
    if (scenario === 'reset') await h.editor.resetConnection();
    else if (scenario === 'cancel') click(h, 'cancelDeleteConfig');
    else {
      const ui = collection();
      if (scenario === 'target') ui.configs[1].name = 'Different preset, same id';
      if (scenario === 'active') ui.configs[0].defaultModel = plain;
      h.change({ revision: scenario === 'revision' ? 8 : 7, user: { ui }, value: { ui } });
    }
    assert.equal(button(h, 'confirmDeleteConfig'), undefined, 'must disarm on re-render: ' + scenario);
    const before = h.current(); old.props.onClick(); assert.equal(h.mutations.length, 0); assert.deepEqual(h.current(), before);
    click(h, 'deleteConfig'); click(h, 'confirmDeleteConfig');
    assert.equal(h.mutations.length, 1); assert.deepEqual(h.mutations[0].ops[0].value.configs, [before.user.ui.configs[0]]);
  }
});

test('an invalid shared note stays discoverable after selecting another model or leaving the page', async context => {
  const h = harness(context); await h.catalog.load(); click(h, 'capabilities'); choose(h, other);
  change(area(h), 'not finished '); choose(h, brief);
  assert.equal(area(h).props.value, note.description); assert.equal(await h.editor.save(), false);
  const warning = flatten(rowsOf(settings(h), 'data-invalid-notes')[0]);
  assert.ok(warning.includes(t('fixNote')));
  warning.find(node => node?.type === 'button' && node.props.children.includes('p / m2')).props.onClick();
  assert.equal(area(h).props.value, 'not finished '); assert.equal(area(h).props['aria-invalid'], true);
  click(h, 'back'); assert.ok(hasText(settings(h), 'p / m2 · ' + t('descriptionInvalid')));
  click(h, 'capabilities'); assert.equal(area(h).props.value, 'not finished ');
  change(area(h), 'finished'); assert.equal(rowsOf(settings(h), 'data-invalid-notes').length, 0);
  assert.equal(await h.editor.save(), true); assert.equal(h.mutations.length, 1);
});
