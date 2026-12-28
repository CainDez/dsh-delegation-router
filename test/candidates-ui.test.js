import { singlePreset } from './preset-fixture.js';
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
const candidates = () => [
  { id: 'fast', name: 'Fast edit', provider: 'p', model: 'm1', effort: 'brief', description: 'Small edits' },
  { id: 'deep', name: 'Deep analysis', provider: 'p', model: 'm1', effort: 'deep', description: 'Detailed analysis' }
];
const nativeCatalog = () => ({ groups: [{ id: 'p', models: [
  { id: 'm1', reasoning: { efforts: [{ id: 'brief', name: 'Brief' }, { id: 'deep', name: 'Deep' }], defaultEffort: 'brief' } },
  { id: 'm2', reasoning: { efforts: [{ id: 'deep', name: 'Deep' }, { id: 'max', name: 'Maximum' }], defaultEffort: 'deep' } },
  { id: 'plain' }
] }], failures: [] });
function harness(value = { ui: singlePreset({ candidates: candidates() }) }) {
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
const openRow = (h, target, row) => { viewOf(h).open(row); return settings(h); };
// Replaces panel()/control()/action(): the whole page is one tree, and every control is found by
// its aria-label inside the page (or inside the editor that ui.open() rendered for one row).
const control = (nodes, key, type = 'select') => nodes.find(node => node?.type === type && node.props['aria-label'] === t(key));
const findButton = (nodes, key) => nodes.find(node => node?.type === 'button' && node.props.children.includes(t(key)));
const findButtons = (nodes, key) => nodes.filter(node => node?.type === 'button' && node.props.children.includes(t(key)));
const rowsOf = (nodes, key) => nodes.filter(node => node?.props && Object.hasOwn(node.props, key));
const editorsOf = (nodes, target) => nodes.filter(node => node?.props?.['data-model-editor'] === target);
const starsOf = nodes => nodes.filter(node => node?.type === 'button' && typeof node.props['aria-label'] === 'string' && node.props['aria-label'].startsWith(t('setDefault')));
const starOf = (nodes, row) => starsOf(nodes).find(node => node.props['aria-label'] === t('setDefault') + ' · ' + (row.name || row.id));
const enableSwitch = nodes => nodes.find(node => node?.type === 'button' && node.props.role === 'switch');
const hasText = (nodes, text) => nodes.some(node => typeof node === 'string' && node.includes(text));
const field = (h, key, type = 'select') => control(settings(h), key, type);
const button = (h, key) => findButton(settings(h), key);

test('same model supports named candidates with one effort and no automatic default', async () => {
  const h = harness(); await h.catalog.load(); const before = h.current();
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, undefined);
  const list = settings(h);
  assert.deepEqual(rowsOf(list, 'data-candidate').map(node => node.props['data-candidate']), ['fast', 'deep']);
  // Only the opened row renders an editor, so each candidate of the same model is checked on its own.
  const efforts = [];
  for (const row of h.editor.getSnapshot().draft.candidates) {
    const nodes = openRow(h, 'preset', row);
    assert.equal(editorsOf(nodes, 'preset').length, 1);
    assert.equal(control(nodes, 'chooseModel').props.value, plugin.modelKey({ provider: 'p', model: 'm1' }));
    efforts.push(control(nodes, 'effort').props.value);
  }
  assert.deepEqual(efforts, [JSON.stringify('brief'), JSON.stringify('deep')]);
  h.ui.go('main');
  starOf(settings(h), h.editor.getSnapshot().draft.candidates[1]).props.onClick();
  const toggle = enableSwitch(settings(h));
  assert.equal(toggle.props['aria-checked'], false); toggle.props.onClick();
  assert.equal(h.editor.getSnapshot().draft.enabled, true);
  assert.deepEqual(h.current(), before); assert.equal(await h.editor.save(), true);
  const saved = h.current().value.ui;
  assert.equal(saved.schemaVersion, 6);
  assert.deepEqual(saved.configs[0].candidates, candidates()); assert.equal(saved.configs[0].defaultCandidateId, 'deep');
  assert.equal(Object.hasOwn(saved, 'candidates'), false); assert.equal(saved.enabled, true);
  assert.equal(Object.hasOwn(h.current().value.ui, 'teams'), false); h.dispose();
});

test('names do not rename stable ids, and deleting a default requires an explicit replacement or clear', async () => {
  const h = harness({ ui: singlePreset({ candidates: candidates(), defaultCandidateId: 'fast' }) });
  const list = settings(h);
  // The stable id is read-only row identity; no control anywhere can type or pick one.
  assert.equal(list.filter(node => ['input', 'select', 'textarea'].includes(node?.type) && node.props['aria-label'] === 'id').length, 0);
  assert.deepEqual(rowsOf(list, 'data-candidate').map(node => node.props['data-candidate']), ['fast', 'deep']);
  const opened = openRow(h, 'preset', h.editor.getSnapshot().draft.candidates[0]);
  assert.equal(editorsOf(opened, 'preset').length, 1);
  assert.equal(opened.filter(node => ['input', 'select', 'textarea'].includes(node?.type) && node.props['aria-label'] === 'id').length, 0);
  const name = control(opened, 'name', 'input');
  assert.equal(typeof name.props.onCompositionStart, 'function'); assert.equal(typeof name.props.onCompositionEnd, 'function');
  name.props.onChange({ target: { value: 'renamed' } });
  assert.equal(h.editor.getSnapshot().draft.candidates[0].id, 'fast'); assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, 'fast');
  name.props.onCompositionStart(); assert.equal(await h.editor.save(), false); name.props.onCompositionEnd();
  h.ui.go('main');
  assert.deepEqual(rowsOf(settings(h), 'data-candidate').map(node => node.props['data-candidate']), ['fast', 'deep']);
  assert.equal(await h.editor.save(), true);
  findButton(openRow(h, 'preset', h.editor.getSnapshot().draft.candidates[0]), 'remove').props.onClick();
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, 'fast'); assert.equal(await h.editor.save(), false);
  starOf(settings(h), h.editor.getSnapshot().draft.candidates[0]).props.onClick();
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, 'deep'); assert.equal(await h.editor.save(), true);
  findButton(openRow(h, 'preset', h.editor.getSnapshot().draft.candidates[0]), 'remove').props.onClick();
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, 'deep'); assert.equal(await h.editor.save(), false);
  // With routing off, the list (including the empty state) can clear the old default directly.
  const dangling = settings(h);
  assert.equal(editorsOf(dangling, 'preset').length, 0);
  findButton(dangling, 'clearDefault').props.onClick();
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, undefined);
  assert.deepEqual(copy(h.editor.getSnapshot().draft.candidates), []);
  assert.equal(await h.editor.save(), true); h.dispose();
});

test('empty lists and duplicate ids cannot enable routing or accept forged defaults', async () => {
  const h = harness({ ui: singlePreset(plugin.emptyDraft()) });
  const toggle = enableSwitch(settings(h));
  assert.equal(toggle.props['aria-checked'], false); toggle.props.onClick();
  assert.equal(await h.editor.save(), false);
  assert.equal(h.mutations.length, 0);
  // Without rows the page offers no default control at all, so no id can be forged through it.
  const empty = settings(h);
  assert.equal(starsOf(empty).length, 0); assert.equal(findButton(empty, 'clearDefault'), undefined);
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, undefined);
  h.editor.edit(next => { next.candidates = candidates(); next.candidates[1].id = 'fast'; });
  const rows = settings(h);
  assert.deepEqual(rowsOf(rows, 'data-candidate').map(node => node.props['data-candidate']), ['fast', 'fast']);
  starOf(rows, h.editor.getSnapshot().draft.candidates[1]).props.onClick();
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, undefined);
  assert.equal(await h.editor.save(), false); h.dispose();
});

test('unsupported entry fields and schema versions stay read-only', async () => {
  for (const value of [
    { policy: { ...copy(plugin.emptyDraft()), candidates: candidates() } },
    { ui: { schemaVersion: 0 } },
    { ui: { schemaVersion: 1, models: [] } },
    { ui: { schemaVersion: 3, candidates: 'broken' } },
    { ui: { schemaVersion: 3, unexpected: [] } },
    { ui: { ...singlePreset({ candidates: candidates() }), schemaVersion: 5 } },
    { ui: { ...singlePreset({ candidates: candidates() }), teams: { enabled: false } } },
    { ui: singlePreset({ candidates: [{ ...candidates()[0], retained: 'unknown key' }, candidates()[1]], defaultCandidateId: 'fast' }) },
    { ui: singlePreset({ candidates: candidates(), limits: { maxPendingStarts: 1, unknown: 2 } }) },
    { ui: null }
  ]) {
    const h = harness(value), before = h.current(), state = h.editor.getSnapshot();
    assert.equal(state.invalidSource, true); assert.deepEqual(copy(state.draft), copy(plugin.emptyDraft()));
    const nodes = settings(h);
    assert.ok(hasText(nodes, t('invalidSource')));
    if (Number.isInteger(value.ui?.schemaVersion)) assert.ok(hasText(nodes, 'ui.schemaVersion: ' + value.ui.schemaVersion));
    assert.equal(nodes.some(node => node?.type === 'pre'), false);
    // Read-only sources render no editing surface: no add control, no rows, no editor, disabled switch.
    assert.equal(findButtons(nodes, 'addCandidate').length, 0); assert.equal(rowsOf(nodes, 'data-candidate').length, 0);
    assert.equal(editorsOf(nodes, 'preset').length, 0); assert.equal(enableSwitch(nodes).props.disabled, true);
    assert.equal(h.editor.addCandidate(), false);
    assert.equal(h.editor.edit(next => { next.enabled = true; }), false); assert.equal(await h.editor.save(), false);
    assert.equal(h.mutations.length, 0); assert.deepEqual(h.current(), before); h.dispose();
  }
});

test('only an explicit native replacement releases the readonly invalid state after reload', async () => {
  const h = harness({ policy: { ...copy(plugin.emptyDraft()), candidates: candidates() } });
  h.editor.resetConnection(); await h.editor.reload();
  assert.equal(h.editor.getSnapshot().invalidSource, true);
  assert.equal(h.editor.edit(next => { next.enabled = true; }), false);
  const replacement = singlePreset({ candidates: candidates() });
  h.change({ revision: 8, user: { ui: replacement }, value: { ui: replacement } });
  await h.editor.reload(); assert.equal(h.editor.getSnapshot().invalidSource, false);
  const nodes = openRow(h, 'preset', h.editor.getSnapshot().draft.candidates[0]);
  control(nodes, 'description', 'textarea').props.onChange({ target: { value: 'manual edit' } });
  assert.equal(await h.editor.save(), true); assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].revision, 8);
  const written = h.mutations[0].ops[0].value;
  assert.equal(written.schemaVersion, 6);
  assert.deepEqual(written.configs[0].candidates, [{ ...candidates()[0], description: 'manual edit' }, candidates()[1]]);
  assert.equal(Object.hasOwn(written, 'candidates'), false); h.dispose();
});

test('invalid effective or hidden raw sources fence stale callbacks; a newer host document discards the input', async () => {
  for (const hidden of [false, true]) for (const bumped of [false, true]) {
    const h = harness(); await h.catalog.load();
    const nodes = openRow(h, 'preset', h.editor.getSnapshot().draft.candidates[0]);
    const name = control(nodes, 'name', 'input'), model = control(nodes, 'chooseModel'), effort = control(nodes, 'effort');
    control(nodes, 'description', 'textarea').props.onChange({ target: { value: 'retain dirty draft' } });
    const draft = copy(h.editor.getSnapshot().draft), original = { schemaVersion: 0 };
    const value = hidden ? h.current().value : { ui: original };
    h.change(bumped ? { revision: 8, user: { ui: original }, value } : { user: { ui: original }, value });
    const state = h.editor.getSnapshot();
    assert.equal(state.invalidSource, true);
    if (bumped) {
      // A newer host document wins: the input is discarded with a conflict notice, never resent.
      assert.equal(state.dirty, false); assert.equal(state.conflicted, false); assert.equal(state.error, t('conflict'));
      // Only the host document remains; the discarded input never survives a newer revision.
      assert.equal(state.draft.candidates.some(row => row.description === 'retain dirty draft'), false);
      assert.equal(state.draft.candidates.length, hidden ? 2 : 0);
    } else {
      // The same generation keeps the dirty draft and only fences writes.
      assert.equal(state.dirty, true); assert.deepEqual(copy(state.draft), draft);
    }
    name.props.onChange({ target: { value: 'stale' } });
    model.props.onChange({ target: { value: plugin.modelKey({ provider: 'p', model: 'm2' }) } });
    effort.props.onChange({ target: { value: JSON.stringify('deep') } });
    assert.equal(await h.editor.save(), false);
    h.editor.resetConnection(); assert.equal(await h.editor.save(), false); await h.editor.reload();
    assert.equal(h.editor.getSnapshot().invalidSource, true);
    assert.equal(h.editor.addCandidate(), false); assert.equal(h.mutations.length, 0); h.dispose();
  }
});

test('reset fences stale candidate edits without discarding drafts', () => {
  const h = harness(), name = control(openRow(h, 'preset', h.editor.getSnapshot().draft.candidates[0]), 'name', 'input');
  h.editor.edit(next => { next.candidates[0].description = 'dirty'; }); h.editor.resetConnection();
  const retained = copy(h.editor.getSnapshot().draft); name.props.onChange({ target: { value: 'stale' } }); assert.deepEqual(copy(h.editor.getSnapshot().draft), retained); h.dispose();
});

test('simultaneous policy and ui keys cannot be merged or overwritten', async () => {
  const h = harness({ ui: singlePreset({ candidates: candidates() }), policy: {} });
  const nodes = settings(h);
  assert.ok(hasText(nodes, t('invalidSource')));
  assert.equal(findButton(nodes, 'addCandidate'), undefined); assert.equal(h.editor.addCandidate(), false);
  assert.equal(h.editor.getSnapshot().dirty, false);
  assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0); h.dispose();
});

test('both languages expose responsive native controls and honest capability boundaries', () => {
  const h = harness();
  for (const language of ['zh', 'en']) {
    const dictionary = plugin.dictionaries[language], translate = key => dictionary[key] ?? key;
    h.ui = new plugin.RouterView();
    const roots = [];
    const render = () => { const tree = plugin.RouterSettings({ editor: h.editor, catalog: h.catalog, ui: h.ui, t: translate }); roots.push(tree); return flatten(tree); };
    const nodes = render();
    for (const key of ['title', 'authority', 'executionEvidence']) assert.ok(nodes.includes(dictionary[key]), key);
    assert.ok(hasText(nodes, dictionary.presetModels), 'presetModels');
    assert.equal(nodes.some(node => node?.type === 'details'), false); // boundaries are never behind a collapsed disclosure
    // The default is a per-row star plus its badge, both fully localized.
    assert.notEqual(dictionary.setDefault, 'setDefault'); assert.notEqual(dictionary.defaultBadge, 'defaultBadge');
    const star = nodes.find(node => node?.type === 'button' && typeof node.props['aria-label'] === 'string' && node.props['aria-label'].startsWith(dictionary.setDefault));
    assert.equal(star.props['aria-label'], dictionary.setDefault + ' · Fast edit');
    h.ui.open(h.editor.getSnapshot().draft.candidates[0]);
    const editor = render();
    for (const key of ['name', 'description', 'effort', 'chooseModel']) assert.ok(editor.includes(dictionary[key]), key);
    h.ui.go('advanced');
    const advanced = render();
    assert.ok(advanced.some(node => node?.props?.['data-router-view'] === 'advanced'));
    assert.ok(advanced.includes(dictionary.advanced)); assert.ok(advanced.includes(dictionary.authority)); assert.ok(advanced.includes(dictionary.limits));
    assert.equal(rowsOf(advanced, 'data-pool-candidate').length, 0);
    assert.equal(advanced.filter(node => node?.type === 'input').length, 2);
    for (const key of ['maxActivePerModel', 'metadataTimeoutMs'])
      assert.equal(advanced.filter(node => node?.type === 'input' && node.props['aria-label'] === dictionary[key]).length, 1, key);
    // Responsive native controls: sizing and overflow rules live in the one shared sheet, never inline.
    const all = [...nodes, ...editor, ...advanced];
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
      ['dr-chip', 'min-height: 30px'], ['dr-star', 'height: 28px'], ['dr-switch', 'height: 24px'], ['dr-input', 'min-height: 34px'], ['dr-textarea', 'min-height: 84px']])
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
    for (const name of ['dr-root', 'dr-page', 'dr-head', 'dr-sec', 'dr-sub-head', 'dr-field', 'dr-row', 'dr-chips', 'dr-input', 'dr-status-text'])
      assert.ok(rule(name).includes('min-width: 0'), name);
    if (language === 'zh') { assert.match(dictionary.authority, /仅传文本，不转发图片/); assert.match(dictionary.executionEvidence, /保存或列出.*不会执行.*不能证明.*实际路由.*router_status/); }
    else { assert.match(dictionary.authority, /text-only.*does not forward images/); assert.match(dictionary.executionEvidence, /Saving or listing.*does not execute.*prove actual child routing.*router_status/); }
  }
  assert.equal(h.mutations.length, 0); h.dispose();
});

test('ack normalization fills only descriptions and documented defaults, not routes or unknown extras', () => {
  const { description: _description, ...profile } = candidates()[0];
  const base = { schemaVersion: 6, activeConfigId: 'a', configs: [{ id: 'a', name: 'Alpha', candidates: [profile] }] };
  assert.deepEqual(copy(plugin.normalizeAckUi(base)), { ...base, enabled: false, limits: copy(plugin.emptyDraft().limits),
    configs: [{ ...base.configs[0], candidates: [{ ...profile, description: '' }] }] });
  for (const rows of [ui => ui.configs[0].candidates]) {
    const changed = copy(base);
    rows(changed)[0].effort = null;
    assert.notDeepEqual(copy(plugin.normalizeAckUi(base)), copy(plugin.normalizeAckUi(changed)));
    rows(changed)[0].effort = 'brief'; rows(changed)[0].unknown = [];
    assert.deepEqual(copy(plugin.normalizeAckUi(changed)), changed);
  }
  // An empty or malformed source is never repaired into a valid v6 acknowledgement.
  assert.deepEqual(copy(plugin.normalizeAckUi({})), {});
  assert.deepEqual(copy(plugin.normalizeAckUi({ schemaVersion: 3, candidates: [], extra: true })), { schemaVersion: 3, candidates: [], extra: true });
});

test('fresh configuration starts empty with no template seeding, default or write', async () => {
  const h = harness({}); const before = h.current();
  assert.deepEqual(copy(h.editor.getSnapshot().draft), copy(plugin.emptyDraft()));
  const nodes = settings(h);
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, undefined);
  assert.equal(starsOf(nodes).length, 0); assert.equal(findButton(nodes, 'clearDefault'), undefined);
  assert.equal(enableSwitch(nodes).props['aria-checked'], false);
  assert.ok(nodes.includes(t('noCandidates')));
  const adds = findButtons(nodes, 'addCandidate');
  assert.ok(adds.length > 0); assert.ok(adds.every(node => node.props.disabled === false));
  assert.equal(nodes.filter(node => node?.type === 'select' && [t('chooseModel'), t('effort')].includes(node.props['aria-label'])).length, 0);
  assert.equal(nodes.some(node => node?.type === 'option' && /Low|High|Max/.test(String(node.props.children))), false);
  const response = nativeCatalog(); response.default = { provider: 'global-provider', model: 'global-model', reasoningEffort: 'deep' };
  h.response(response); await h.catalog.load(); assert.deepEqual(h.catalogCalls, [[]]);
  assert.deepEqual(copy(h.editor.getSnapshot().draft), copy(plugin.emptyDraft()));
  assert.doesNotMatch(JSON.stringify(settings(h)), /global-provider|global-model/);
  assert.deepEqual(h.current(), before); assert.equal(h.mutations.length, 0); h.dispose();
});

test('explicit model selection fixes the pair and derives the exact advertised effort', async () => {
  const h = harness({ ui: singlePreset(plugin.emptyDraft()) }); await h.catalog.load();
  button(h, 'addCandidate').props.onClick();
  let nodes = settings(h);
  assert.equal(editorsOf(nodes, 'preset').length, 1);
  field(h, 'chooseModel').props.onChange({ target: { value: plugin.modelKey({ provider: 'p', model: 'm2' }) } });
  assert.deepEqual(copy(h.editor.getSnapshot().draft.candidates), [{ id: 'candidate-1', name: '', provider: 'p', model: 'm2', effort: 'deep', description: '' }]);
  field(h, 'chooseModel').props.onChange({ target: { value: plugin.modelKey({ provider: 'p', model: 'm1' }) } });
  assert.deepEqual(copy(h.editor.getSnapshot().draft.candidates), [{ id: 'candidate-1', name: '', provider: 'p', model: 'm1', effort: 'brief', description: '' }]);
  field(h, 'chooseModel').props.onChange({ target: { value: plugin.modelKey({ provider: 'p', model: 'plain' }) } });
  assert.equal(h.editor.getSnapshot().draft.candidates[0].effort, null);
  nodes = settings(h);
  assert.ok(nodes.includes(t('noReasoning')));
  control(nodes, 'name', 'input').props.onChange({ target: { value: 'Mine' } });
  h.ui.go('main');
  starOf(settings(h), h.editor.getSnapshot().draft.candidates[0]).props.onClick();
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, 'candidate-1');
  assert.equal(await h.editor.save(), true);
  assert.deepEqual(h.current().value.ui.configs[0].candidates, [{ id: 'candidate-1', name: 'Mine', provider: 'p', model: 'plain', effort: null, description: '' }]);
  h.dispose();
});

test('undeclared native default needs one real effort, with no synthetic default option', async () => {
  const h = harness({ ui: singlePreset(plugin.emptyDraft()) }); await h.catalog.load();
  button(h, 'addCandidate').props.onClick();
  const response = nativeCatalog(); response.groups[0].models.push({ id: 'no-default', reasoning: { efforts: [{ id: 'real', name: 'Real effort' }] } });
  h.response(response); await h.catalog.load();
  field(h, 'chooseModel').props.onChange({ target: { value: plugin.modelKey({ provider: 'p', model: 'no-default' }) } });
  assert.equal(h.editor.getSnapshot().draft.candidates[0].effort, '');
  const nodes = settings(h), picker = field(h, 'effort'); assert.ok(nodes.includes(t('effortRequired')));
  assert.deepEqual(flatten(picker).filter(node => node?.type === 'option').map(node => node.props.value), ['', JSON.stringify('real')]);
  const before = copy(h.editor.getSnapshot()); picker.props.onChange({ target: { value: JSON.stringify('default') } }); assert.deepEqual(copy(h.editor.getSnapshot()), before);
  control(nodes, 'name', 'input').props.onChange({ target: { value: 'No default' } });
  h.ui.go('main');
  starOf(settings(h), h.editor.getSnapshot().draft.candidates[0]).props.onClick();
  assert.equal(h.editor.getSnapshot().draft.defaultCandidateId, 'candidate-1');
  control(openRow(h, 'preset', h.editor.getSnapshot().draft.candidates[0]), 'effort').props.onChange({ target: { value: JSON.stringify('real') } });
  assert.equal(h.editor.getSnapshot().draft.candidates[0].effort, 'real');
  assert.equal(await h.editor.save(), true); h.dispose();
});

test('saved stale effort remains visible and cannot be newly selected', async () => {
  const ui = { ...copy(plugin.emptyDraft()), candidates: candidates(), defaultCandidateId: 'fast' }; ui.candidates[0].effort = 'old-effort';
  const h = harness({ ui: singlePreset(ui) }); await h.catalog.load();
  const nodes = openRow(h, 'preset', h.editor.getSnapshot().draft.candidates[0]), picker = control(nodes, 'effort');
  assert.ok(nodes.some(node => node?.type === 'optgroup' && node.props.label === 'p (p)'));
  const unknown = flatten(picker).find(node => node?.type === 'option' && node.props.value === JSON.stringify('old-effort'));
  assert.equal(unknown.props.disabled, true); const before = copy(h.editor.getSnapshot());
  picker.props.onChange({ target: { value: JSON.stringify('old-effort') } }); assert.deepEqual(copy(h.editor.getSnapshot()), before);
  picker.props.onChange({ target: { value: JSON.stringify('brief') } }); assert.equal(h.editor.getSnapshot().draft.candidates[0].effort, 'brief');
  assert.equal(h.editor.getSnapshot().draft.candidates[0].id, 'fast'); h.dispose();
});

test('saved exact custom or null efforts survive catalog changes without silent replacement', async () => {
  for (const effort of ['provider-custom', null]) {
    const ui = { ...copy(plugin.emptyDraft()), candidates: candidates(), defaultCandidateId: 'fast' }; ui.candidates[0].effort = effort;
    const h = harness({ ui: singlePreset(ui) }), before = copy(h.editor.getSnapshot());
    await h.catalog.load(); h.response({ groups: [], failures: [] }); await h.catalog.load();
    assert.deepEqual(copy(h.editor.getSnapshot()), before); assert.equal(h.editor.getSnapshot().dirty, false);
    const nodes = openRow(h, 'preset', h.editor.getSnapshot().draft.candidates[0]);
    assert.equal(nodes.includes(t('noReasoning')), false);
    const saved = flatten(control(nodes, 'effort')).find(node => node?.type === 'option' && node.props.value === JSON.stringify(effort));
    assert.equal(saved.props.disabled, true); assert.ok(nodes.includes(t('catalogMissing')));
    control(nodes, 'description', 'textarea').props.onChange({ target: { value: 'Edited only description' } });
    assert.equal(await h.editor.save(), true); assert.equal(h.current().value.ui.configs[0].candidates[0].effort, effort); h.dispose();
  }
});

test('blank candidates block autosave until complete and enabling requires an explicit default', async () => {
  const h = harness({ ui: singlePreset(plugin.emptyDraft()) }); await h.catalog.load();
  button(h, 'addCandidate').props.onClick();
  enableSwitch(settings(h)).props.onClick();
  assert.equal(plugin.validDraft(h.editor.getSnapshot().draft), false); assert.equal(await h.editor.save(), false);
  assert.equal(h.mutations.length, 0);
  control(settings(h), 'name', 'input').props.onChange({ target: { value: 'Incomplete' } });
  field(h, 'chooseModel').props.onChange({ target: { value: plugin.modelKey({ provider: 'p', model: 'm1' }) } });
  assert.equal(plugin.validDraft(h.editor.getSnapshot().draft), false); // enabling still requires a preset default
  field(h, 'effort').props.onChange({ target: { value: JSON.stringify('brief') } });
  assert.equal(plugin.validDraft(h.editor.getSnapshot().draft), false); // enabled without default
  assert.ok(settings(h).some(node => typeof node === 'string' && node.includes(t('autosaveIncomplete'))));
  h.ui.go('main');
  starOf(settings(h), h.editor.getSnapshot().draft.candidates[0]).props.onClick();
  assert.equal(plugin.validDraft(h.editor.getSnapshot().draft), true);
  assert.equal(await h.editor.save(), true); assert.equal(h.mutations.length, 1);
  assert.deepEqual(h.current().value.ui.configs[0].candidates, [{ id: 'candidate-1', name: 'Incomplete', provider: 'p', model: 'm1', effort: 'brief', description: '' }]);
  h.dispose();
});

test('candidate cap of 128 is enforced on the add button and editor', async () => {
  for (const length of [127, 128]) {
    const ui = { ...copy(plugin.emptyDraft()), candidates: Array.from({ length }, (_, index) => ({ ...candidates()[0], id: 'custom-' + index })) };
    const h = harness({ ui: singlePreset(ui) }); const before = copy(h.editor.getSnapshot());
    if (length === 128) { assert.equal(button(h, 'addCandidate').props.disabled, true); assert.equal(h.editor.addCandidate(), false); assert.deepEqual(copy(h.editor.getSnapshot()), before); }
    else { assert.equal(button(h, 'addCandidate').props.disabled, false); assert.equal(h.editor.addCandidate(), true); assert.equal(h.editor.getSnapshot().draft.candidates.length, 128); }
    h.dispose();
  }
});

test('candidate controls keep reset, dirty and conflict protections', async () => {
  const h = harness({ ui: singlePreset(plugin.emptyDraft()) });
  // The add control only exists while no row editor is open, so its stale callback is captured first.
  const add = button(h, 'addCandidate'); add.props.onClick();
  const nodes = settings(h);
  assert.equal(editorsOf(nodes, 'preset').length, 1);
  const source = control(nodes, 'chooseModel'), effort = control(nodes, 'effort'), before = copy(h.editor.getSnapshot().draft);
  h.editor.resetConnection(); source.props.onChange({ target: { value: plugin.modelKey({ provider: 'p', model: 'm2' }) } }); effort.props.onChange({ target: { value: JSON.stringify('deep') } }); add.props.onClick();
  assert.deepEqual(copy(h.editor.getSnapshot().draft), before); assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0);
  await h.editor.reload(); assert.deepEqual(copy(h.editor.getSnapshot().draft.candidates), []);
  button(h, 'addCandidate').props.onClick(); h.change({ revision: 8 });
  // A newer host document wins: the input is discarded with a conflict notice and never resent.
  const state = h.editor.getSnapshot();
  assert.equal(state.dirty, false); assert.equal(state.conflicted, false); assert.equal(state.error, t('conflict'));
  assert.deepEqual(copy(state.draft.candidates), []);
  assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0); h.dispose();
});
