import { role, singlePreset, target } from './direct-fixture.js';
import { singlePreset as legacyPreset } from './preset-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
let definition;
const React = {
  Fragment: 'fragment',
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
  useState: value => [value, () => {}],
  useRef: value => ({ current: value }),
  useEffect: () => {}
};
vm.runInNewContext(source, { setTimeout, clearTimeout, window: { __ModuleLoader__: { load: entry => { definition = entry; } }, confirm: () => true } });
assert.equal(definition.id, 'dsh-delegation-router');
const plugin = definition.factory(name => { assert.equal(name, 'react'); return React; });
const copy = value => JSON.parse(JSON.stringify(value));
const t = key => plugin.dictionaries.zh[key] ?? key;
const stored = extra => ({ ...copy(plugin.emptyDraft()), defaultModel: target('m', 'low'),
  manualModels: [target('m', 'high'), target('extra')], roles: [role('Review', target('m', 'low'))],
  capabilities: [{ provider: 'p', model: 'm', description: 'Detailed analysis' }], ...extra });
const currentDraft = () => stored({ roles: [role('Fast', target('m', 'low'))] });
const seed = editor => editor.edit(next => Object.assign(next, copy(stored())));
const wire = draft => singlePreset(draft, t('initialConfig'));
function host(options = {}) {
  let snapshot = { status: 'ready', writable: true, revision: 2, value: { ui: wire(currentDraft()) }, user: {}, ...options };
  const subscribers = new Set(); const events = new Map(); const mutations = []; const disposers = [], registrations = [], dictionaries = [];
  let nextSnapshot; let loads = 0;
  const notify = () => { for (const fn of subscribers) fn(); };
  const form = { getSnapshot: () => snapshot, subscribe: fn => { subscribers.add(fn); return () => subscribers.delete(fn); }, mutate() { throw Error('boolean-only API would discard original host diagnostic'); } };
  const ctx = {
    configForms: {
      get: id => { assert.equal(id, 'delegation-router'); return form; },
      describe: () => ({ async load() { loads++; if (nextSnapshot) { snapshot = nextSnapshot; nextSnapshot = undefined; notify(); } } })
    },
    remote: { settings: { async mutate(ns, ops, revision) {
      mutations.push({ ns, ops: copy(ops), revision });
      const value = { ui: copy(ops[0].value) };
      nextSnapshot = { status: 'ready', writable: true, revision: revision + 1, value, user: copy(value) };
      return { ok: true, value: { ns, revision: revision + 1, value } };
    } } },
    locale: { bind: ns => { assert.equal(ns, 'delegationRouter'); return t; }, register: (ns, value) => { dictionaries.push({ ns, value }); return () => dictionaries.pop(); } },
    // settings.section* contributions carry no meta.key, so unregistration has to remove the exact row.
    slots: { inject: (_name, fn) => fn(), register: (meta, component) => {
      const row = { meta, component }; registrations.push(row);
      return () => { const index = registrations.indexOf(row); if (index >= 0) registrations.splice(index, 1); };
    } },
    on: (name, fn) => { events.set(name, fn); disposers.push(() => events.delete(name)); },
    effect: fn => { const off = fn(); disposers.push(off); return () => disposers.pop(); }
  };
  const editor = new plugin.RouterEditor(ctx, t);
  return { ctx, editor, mutations, registrations, dictionaries, subscribers, events, form, loads: () => loads, current: () => snapshot, change(value) { snapshot = { ...snapshot, ...value }; notify(); }, queue(value) { nextSnapshot = value; }, dispose() { editor.dispose(); for (const off of disposers.reverse()) off?.(); } };
}
function flatten(node) {
  if (node === null || node === undefined || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node === 'string' || typeof node === 'number') return [node];
  if (typeof node.type === 'function') return flatten(node.type(node.props));
  return [node, ...flatten(node.props?.children)];
}
// The host mounts the settings.section component, which is RouterSettings plus the host's own props.
// Logic tests keep their own editor, so they mount the same page with a private view store.
const settings = (h, ui = new plugin.RouterView()) => flatten(plugin.RouterSettings({ editor: h.editor, ui, t }));

test('actual module registers the settings section, its icon and both exact configuration slots, then cleans all contributions', () => {
  const h = host();
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale', 'configForms', 'remote', 'remote:settings', 'remote:models']);
  plugin.apply(h.ctx);
  assert.deepEqual(h.registrations.map(row => copy(row.meta)), [
    { name: 'settings.section', id: 'delegation-router', order: 30 },
    { name: 'settings.section.icon', id: 'delegation-router' },
    { name: 'plugins.bundle.config', key: 'dsh-delegation-router' },
    { name: 'plugins.row.config', key: 'dsh-delegation-router#delegation-router' },
    { name: 'conversation.input.dock', id: 'delegation-router-review', order: 30 }
  ]);
  const [section, icon, bundle, row] = h.registrations;
  // The section label stays a live function so the host can re-read it after a locale switch.
  assert.equal(typeof section.meta.label, 'function'); assert.equal(section.meta.label(), t('nav'));
  assert.equal(icon.component, plugin.RouterIcon);
  assert.equal(icon.component({ size: 16 }).type, 'svg');
  assert.equal(flatten(icon.component({ size: 16 })).filter(node => node?.type === 'path').length, 3);
  // The plugin rows are plain pointers now; the page itself lives in the settings section.
  for (const pointer of [bundle, row]) assert.deepEqual(flatten(pointer.component()), [{ type: 'span', props: { children: [t('summary')] } }, t('summary')]);
  const close = () => {}; const root = section.component({ close });
  assert.equal(root.type, plugin.RouterSettings);
  // The fake createElement folds an empty children array into props; the section itself forwards only the host's props and its own services.
  assert.deepEqual(Object.keys(root.props).filter(key => key !== 'children').sort(), ['catalog', 'close', 'editor', 't', 'ui']);
  assert.ok(root.props.editor instanceof plugin.RouterEditor); assert.ok(root.props.catalog instanceof plugin.ModelCatalog);
  assert.ok(root.props.ui instanceof plugin.RouterView);
  assert.equal(root.props.t, t); assert.equal(root.props.close, close);
  const nodes = flatten(root);
  assert.equal(nodes.filter(node => node?.props?.['data-router-workspace'] === true).length, 1);
  assert.equal(nodes.filter(node => node?.type === 'style').length, 1);
  assert.equal(nodes.filter(node => node?.props?.['data-router-view'] === 'main').length, 1);
  assert.equal(h.dictionaries.length, 1); assert.equal(h.subscribers.size, 2); assert.ok(h.events.has('connection/reset'));
  h.dispose(); assert.equal(h.subscribers.size, 0); assert.equal(h.registrations.length, 0); assert.equal(h.dictionaries.length, 0); assert.equal(h.events.size, 0);
});

test('direct model editing changes only the detached draft and never enables routing', () => {
  const h = host(), before = copy(h.current().value); seed(h.editor);
  const draft = h.editor.getSnapshot().draft;
  assert.equal(draft.enabled, false); assert.equal(Object.hasOwn(draft, 'teams'), false);
  assert.equal(draft.defaultModel.effort, 'low');
  assert.deepEqual(Array.from(draft.manualModels, item => item.effort), ['high', null]);
  assert.deepEqual(copy(h.current().value), before); assert.equal(h.mutations.length, 0); assert.equal(h.editor.getSnapshot().dirty, true); h.dispose();
});

test('save sends one set-ui transaction and fixed revision, then waits for mirror', async () => {
  const h = host(); seed(h.editor); assert.equal(await h.editor.save(), true);
  assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].ns, 'delegation-router'); assert.equal(h.mutations[0].revision, 2);
  assert.deepEqual(h.mutations[0].ops.map(row => [row.op, row.path]), [['set', ['ui']]]);
  assert.deepEqual(h.mutations[0].ops[0].value, wire(stored()));
  assert.equal(h.loads(), 1); assert.equal(h.editor.getSnapshot().saved, true); assert.equal(h.editor.getSnapshot().dirty, false);
  h.dispose();
});

test('local and server revision conflicts adopt host settings without resubmitting edits', async () => {
  const h = host(); h.editor.edit(draft => { draft.roles[0].name = 'Local edit'; });
  h.change({ revision: 3 }); assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0);
  let state = h.editor.getSnapshot();
  assert.equal(state.error, t('conflict')); assert.equal(state.conflicted, false); assert.equal(state.dirty, false);
  assert.equal(state.draft.roles[0].name, 'Fast');
  h.editor.edit(draft => { draft.roles[0].name = 'Second local edit'; });
  let attempts = 0;
  h.ctx.remote.settings.mutate = async () => {
    attempts++;
    const latest = stored({ roles: [role('Other page', target('m', 'low'))] });
    h.queue({ revision: 4, status: 'ready', writable: true, value: { ui: wire(latest) }, user: { ui: wire(latest) } });
    return { ok: false, error: { code: 'settings/conflict', message: 'expected revision 3, found 4' } };
  };
  assert.equal(await h.editor.save(), false); state = h.editor.getSnapshot();
  assert.equal(state.error, t('conflict')); assert.equal(state.dirty, false); assert.equal(state.conflicted, false);
  assert.equal(state.draft.roles[0].name, 'Other page'); assert.equal(attempts, 1); h.dispose();
});

test('host schema and busy refusal original messages survive with all edits intact', async () => {
  for (const message of ['effort must be an explicit advertised value', 'active work prevents policy switch']) {
    const h = host(); seed(h.editor); const before = JSON.stringify(h.editor.getSnapshot().draft);
    let count = 0; h.ctx.remote.settings.mutate = async () => { count++; return { ok: false, error: { code: 'settings/rejected', message } }; };
    assert.equal(await h.editor.save(), false); assert.equal(count, 1);
    assert.equal(h.editor.getSnapshot().error, message); assert.equal(JSON.stringify(h.editor.getSnapshot().draft), before);
    assert.equal(h.editor.getSnapshot().dirty, true); h.dispose();
  }
});

test('after a refused edit, restoring the effective value clears pending work without a write', async () => {
  const h = host(); let attempts = 0;
  h.ctx.remote.settings.mutate = async () => { attempts++; return { ok: false, error: { code: 'settings/rejected', message: 'Busy' } }; };
  h.editor.edit(next => { next.roles[0].name = 'Not saved'; });
  assert.equal(await h.editor.save(), false); assert.equal(attempts, 1);
  assert.equal(h.editor.getSnapshot().dirty, true);
  h.editor.edit(next => { next.roles[0].name = 'Fast'; });
  assert.equal(h.editor.getSnapshot().dirty, false);
  assert.equal(h.editor.getSnapshot().error, ''); assert.equal(h.editor.getSnapshot().canManageConfigs, true);
  assert.equal(await h.editor.save(), false); assert.equal(attempts, 1); h.dispose();
});

test('unavailable/loading/read-only states cannot edit or save', async () => {
  for (const options of [{ status: 'loading' }, { status: 'unavailable' }, { writable: false }]) {
    const h = host(options); seed(h.editor); assert.equal(h.editor.getSnapshot().dirty, false);
    assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0); h.dispose();
  }
});

test('invalid sources stay read-only without overwriting', async () => {
  for (const value of [
    { ui: { schemaVersion: 3, ...stored() } },
    { ui: { schemaVersion: 4, activeConfigId: 'a', candidates: [], configs: [{ id: 'a', name: 'A', overrides: [] }] } },
    { ui: { ...wire(stored()), candidates: [] } },
    { ui: { ...wire(stored()), teams: { enabled: false } } },
    { ui: { ...wire(stored()), defaultPreset: 'fast' } },
    { ui: { ...wire(stored()), limits: { maxPendingStarts: 1, unknown: 2 } } },
    { ui: wire(stored({ defaultModel: { ...target('m', 'low'), retained: 'unknown key' } })) },
    { ui: {} },
    { ui: null },
    { policy: stored() },
    { ui: wire(stored()), policy: {} },
    Object.assign({ ui: wire(stored()) }, { policy: undefined })
  ]) {
    const h = host({ value }), state = h.editor.getSnapshot();
    assert.equal(state.invalidSource, true);
    assert.deepEqual(copy(state.draft), copy(plugin.emptyDraft()));
    assert.equal(h.editor.edit(next => { next.enabled = true; }), false);
    assert.equal(await h.editor.save(), false); assert.equal(await h.editor.createConfig('Do not overwrite'), false); assert.equal(h.mutations.length, 0);
    const nodes = settings(h);
    // Never send an unrecognized document to the rendered page.
    assert.ok(nodes.some(node => typeof node === 'string' && node.includes(t('invalidSource'))), t('invalidSource'));
    assert.ok(nodes.some(node => node?.props?.role === 'alert'), 'role=alert');
    assert.equal(nodes.some(node => node?.type === 'pre'), false);
    assert.equal(Object.hasOwn(state, 'invalidOriginal'), false);
    h.dispose();
  }
});

test('accepted but unverified save blocks repeat mutation and preserves draft', async () => {
  const h = host(); seed(h.editor);
  h.ctx.remote.settings.mutate = async () => { h.mutations.push({}); return { ok: true, value: { revision: 3 } }; };
  assert.equal(await h.editor.save(), false); assert.equal(h.editor.getSnapshot().receiptUnverified, true);
  assert.equal(h.editor.getSnapshot().dirty, true); assert.equal(h.editor.getSnapshot().error, t('verifyFailed'));
  assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 1); h.dispose();
});

test('late save settlement after dispose cannot publish or mutate another profile', async () => {
  const h = host(); seed(h.editor); let release;
  h.ctx.remote.settings.mutate = async () => await new Promise(resolve => { release = resolve; });
  const pending = h.editor.save(); assert.equal(h.editor.getSnapshot().saving, true); h.editor.dispose();
  release({ ok: true, value: { revision: 3 } }); assert.equal(await pending, false); assert.equal(h.loads(), 0); assert.equal(h.subscribers.size, 0);
});

test('schema-default-filled effective settings acknowledge the exact raw user write', async () => {
  const raw = wire(currentDraft()); delete raw.capabilities;
  const h = host({ value: { ui: raw } });
  h.editor.edit(draft => { draft.roles[0].name = 'Changed'; delete draft.limits; });
  const desired = wire({ ...copy(h.editor.getSnapshot().draft), capabilities: undefined });
  h.ctx.remote.settings.mutate = async (_ns, ops) => {
    assert.deepEqual(copy(ops[0].value), desired);
    // Independent Host-schema fixture, not the function under test.
    const effective = copy(desired);
    effective.capabilities = [];
    effective.limits = { maxActivePerModel: 8, metadataTimeoutMs: 5000 };
    h.queue({ status: 'ready', writable: true, revision: 3, user: { ui: desired }, value: { ui: effective } });
    return { ok: true, value: { revision: 3 } };
  };
  assert.equal(await h.editor.save(), true); assert.equal(h.editor.getSnapshot().receiptUnverified, false); assert.equal(h.editor.getSnapshot().savedButNotLive, false); h.dispose();
});

test('higher-layer effective overrides are saved but not live and cannot overwrite a different raw collection', async () => {
  for (const [validEffective, override] of [
    [true, value => { value.ui.enabled = true; }],
    [false, value => { value.ui.schemaVersion = 2; }],
    [true, value => { value.ui.configs[0].manualModels.push(target('higher-model')); }],
    [true, value => { value.ui.configs[0].defaultModel.effort = 'high'; }],
    [false, value => { value.ui.configs[0].defaultModel.extra = []; }],
    [false, value => { value.ui.extra = false; }]
  ]) {
    const h = host(); seed(h.editor); const desired = copy(h.editor.getSnapshot().draft);
    h.ctx.remote.settings.mutate = async () => {
      const raw = wire(desired), value = { ui: copy(raw) }; override(value);
      h.queue({ status: 'ready', writable: true, revision: 3, user: { ui: raw }, value });
      return { ok: true, value: { revision: 3 } };
    };
    assert.equal(await h.editor.save(), false); const state = h.editor.getSnapshot();
    assert.equal(state.saved, false); assert.equal(state.savedButNotLive, true); assert.equal(state.receiptUnverified, false);
    if (validEffective) assert.deepEqual(copy(state.draft), copy(plugin.projectConfigSet(plugin.configSetFrom(h.current().value, t('initialConfig')))));
    else assert.deepEqual(copy(state.draft), desired); // an invalid effective source is not projected into draft fields
    assert.equal(state.dirty, false);
    assert.equal(state.invalidSource, true);
    assert.equal(h.editor.edit(next => { next.roles[0].name = 'Overwriting edit'; }), false);
    assert.ok(settings(h).includes(t('savedButNotLive')));
    h.dispose();
  }
});

test('failed reload retains draft and uncertain write fence until raw and effective verification succeeds', async () => {
  const h = host(); seed(h.editor); const desired = copy(h.editor.getSnapshot().draft);
  h.ctx.remote.settings.mutate = async () => { h.mutations.push({}); return { ok: true, value: { revision: 3 } }; };
  assert.equal(await h.editor.save(), false);
  const load = h.editor.mirror.load;
  h.editor.mirror.load = async () => { throw Error('refresh transport unavailable'); };
  await h.editor.reload();
  assert.equal(h.editor.getSnapshot().error, 'refresh transport unavailable');
  assert.equal(h.editor.getSnapshot().receiptUnverified, true); assert.deepEqual(copy(h.editor.getSnapshot().draft), desired);
  assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 1);
  h.editor.mirror.load = load;
  await h.editor.reload(); assert.equal(h.editor.getSnapshot().receiptUnverified, true); // A stale ready mirror is not evidence.
  h.queue({ status: 'ready', writable: true, revision: 3, user: { ui: wire(desired) }, value: { ui: wire(desired) } });
  await h.editor.reload(); assert.equal(h.editor.getSnapshot().receiptUnverified, false); assert.equal(h.editor.getSnapshot().saved, true); h.dispose();
});

test('raw invalid user sources cannot be silently overwritten through a valid effective layer', async () => {
  const legacyBroken = legacyPreset({ candidates: [{ id: 'one', name: 'Legacy example', ...target('m') }], defaultCandidateId: 'missing' });
  for (const user of [{ ui: { schemaVersion: 0 } }, { ui: legacyBroken }, { policy: stored() }, { ui: wire(stored()), policy: {} }]) {
    const h = host({ user, value: { ui: wire(stored()) } });
    assert.equal(h.editor.getSnapshot().invalidSource, true);
    assert.equal(h.editor.edit(next => { next.enabled = true; }), false);
    assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 0);
    assert.deepEqual(copy(h.current().user), user); h.dispose();
  }
});

test('hidden raw invalid sources stay readonly on initial load without dropping their fields', async () => {
  const original = { schemaVersion: 1, enabled: true, models: [{ id: 'old', customField: 'retain' }], rules: [{ effect: { denyModels: ['old'] } }], unknown: { retained: true, apiKey: 'sensitive-legacy-key' } };
  const user = { ui: original, auditFile: 'C:/audit/retained.jsonl' }, h = host({ user, value: { ui: wire(stored()) } });
  const state = h.editor.getSnapshot(); assert.equal(state.invalidSource, true);
  assert.equal(state.invalidVersion, 1);
  assert.doesNotMatch(JSON.stringify(state), /sensitive-legacy-key/);
  const text = settings(h).filter(item => typeof item === 'string').join(' ');
  assert.match(text, /ui.schemaVersion: 1/); assert.doesNotMatch(text, /sensitive-legacy-key|customField|denyModels/);
  assert.equal(h.editor.edit(next => { next.enabled = true; }), false); assert.equal(await h.editor.save(), false);
  await h.editor.reload(); assert.equal(await h.editor.createConfig('Do not overwrite'), false); assert.deepEqual(copy(h.current().user), user);
  assert.equal(h.mutations.length, 0); h.dispose();
});

test('raw conflicting or unsupported structures cannot be overwritten through a supported effective layer', async () => {
  for (const user of [{ ui: { schemaVersion: 9 } }, { ui: { schemaVersion: 3, candidates: 'broken' } }, { ui: null }]) {
    const h = host({ user, value: { ui: wire(stored()) } });
    assert.equal(h.editor.edit(next => { next.enabled = true; }), false); assert.equal(await h.editor.save(), false);
    assert.equal(h.editor.getSnapshot().invalidSource, true);
    assert.equal(h.mutations.length, 0); assert.deepEqual(copy(h.current().user), user); h.dispose();
  }
});

test('unknown outer fields and invalid audit values remain readonly and cannot falsely acknowledge live settings', async () => {
  for (const extra of [{ unexpected: 'retained' }, { auditFile: 7 }]) {
    const original = { ui: wire(stored()), ...extra }, blocked = host({ user: original, value: original });
    assert.equal(blocked.editor.getSnapshot().invalidSource, true);
    assert.deepEqual(copy(blocked.current().user), original);
    assert.equal(Object.hasOwn(blocked.editor.getSnapshot(), 'invalidOriginal'), false);
    assert.equal(blocked.editor.edit(next => { next.enabled = true; }), false);
    assert.equal(await blocked.editor.save(), false); assert.equal(blocked.mutations.length, 0); blocked.dispose();
    const h = host(); seed(h.editor); const desired = wire(h.editor.getSnapshot().draft);
    h.ctx.remote.settings.mutate = async () => {
      h.mutations.push({}); h.queue({ status: 'ready', writable: true, revision: 3,
        user: { ui: desired }, value: { ui: desired, ...extra } }); return { ok: true };
    };
    assert.equal(await h.editor.save(), false); assert.equal(h.editor.getSnapshot().savedButNotLive, true);
    assert.equal(h.editor.getSnapshot().receiptUnverified, false); assert.equal(h.mutations.length, 1); h.dispose();
  }
});

test('canonical save requires exact raw acknowledgement with exact persisted fields', async () => {
  const h = host(); seed(h.editor); const desired = wire(h.editor.getSnapshot().draft);
  h.ctx.remote.settings.mutate = async () => {
    h.mutations.push({}); const raw = { ...copy(desired), extraSourceField: 'higher layer' };
    h.queue({ status: 'ready', writable: true, revision: 3, user: { ui: raw }, value: { ui: desired } });
    return { ok: true };
  };
  assert.equal(await h.editor.save(), false); assert.equal(h.editor.getSnapshot().receiptUnverified, true);
  assert.equal(await h.editor.save(), false); assert.equal(h.mutations.length, 1); h.dispose();
});

test('host refusal diagnostic survives a subsequent refresh failure', async () => {
  const h = host(); seed(h.editor);
  h.ctx.remote.settings.mutate = async () => ({ ok: false, error: { code: 'settings/rejected', message: 'host original validation diagnostic' } });
  h.editor.mirror.load = async () => { throw Error('secondary refresh failure'); };
  assert.equal(await h.editor.save(), false); assert.equal(h.editor.getSnapshot().error, 'host original validation diagnostic');
  assert.equal(h.editor.getSnapshot().dirty, true); h.dispose();
});

test('connection reset fences late acknowledgments even when the new host revision collides', async () => {
  const h = host(), editor = h.editor;
  editor.edit(next => { next.roles[0].name = 'Old connection'; });
  const draft = copy(editor.getSnapshot().draft); let releaseWrite, releaseRead;
  const held = { status: 'ready', view: {} }; let mirror = held;
  editor.mirror.getSnapshot = () => mirror;
  editor.mirror.load = () => new Promise(resolve => { releaseRead = resolve; });
  h.ctx.remote.settings.mutate = () => new Promise(resolve => { releaseWrite = resolve; });
  const pending = editor.save(); const reset = editor.resetConnection();
  assert.equal(typeof releaseRead, 'function', 'reset reads automatically');
  releaseWrite({ ok: true, value: { revision: 3 } });
  assert.equal(await pending, false);
  mirror = { ...held, error: 'still disconnected' }; releaseRead(); await reset;
  const stale = editor.getSnapshot();
  assert.equal(stale.saved, false); assert.equal(stale.connectionReset, true); assert.equal(stale.receiptUnverified, true);
  assert.deepEqual(copy(stale.draft), draft); assert.equal(await editor.save(), false);
  mirror = { status: 'ready', view: {} };
  h.change({ revision: 2, user: {}, value: { ui: wire(currentDraft()) } });
  const ready = editor.getSnapshot();
  assert.equal(ready.connectionReset, false); assert.equal(ready.dirty, false); assert.equal(ready.saved, false);
  assert.equal(ready.error, t('connectionChangesNotConfirmed')); assert.equal(ready.draft.roles[0].name, 'Fast');
  h.dispose();
});

test('a background read from before a connection reset cannot verify the new editor', async () => {
  const h = host(); seed(h.editor); let reached;
  const releases = [], refreshing = new Promise(resolve => { reached = resolve; });
  h.editor.mirror.load = () => new Promise(resolve => { releases.push(resolve); reached(); });
  const pending = h.editor.save(); await refreshing;
  const reset = h.editor.resetConnection(); assert.equal(releases.length, 2);
  releases[0](); assert.equal(await pending, false);
  assert.equal(h.editor.getSnapshot().saved, false); assert.equal(h.editor.getSnapshot().connectionReset, true);
  assert.equal(h.editor.getSnapshot().receiptUnverified, true);
  releases[1](); await reset;
  assert.equal(h.editor.getSnapshot().saved, false); assert.equal(h.editor.getSnapshot().connectionReset, false); h.dispose();
});

test('an unfinished manual choice does not reach autosave or silently choose a default', async () => {
  const h = host({ value: { ui: wire(plugin.emptyDraft()) } }), ui = new plugin.RouterView(), catalog = new plugin.ModelCatalog(h.ctx);
  const nodes = () => flatten(plugin.RouterSettings({ editor: h.editor, catalog, ui, t }));
  const button = key => nodes().find(node => node?.type === 'button' && node.props.children.includes(t(key)));
  const field = key => nodes().find(node => node?.type === 'select' && node.props['aria-label'] === t(key));
  catalog.publish({ status: 'ready', groups: [{ id: 'p', name: 'P', models: [{ id: 'm', reasoning: { efforts: [{ id: 'high', name: 'High' }] } }] }], failures: [] });
  ui.go('usage'); button('addManual').props.onClick();
  assert.equal(field('chooseModel').props.value, '');
  assert.equal(button('confirmAdd').props.disabled, true);
  field('chooseModel').props.onChange({ target: { value: plugin.modelKey(target('m')) } });
  assert.equal(field('effort').props.value, '');
  assert.equal(button('confirmAdd').props.disabled, true);
  assert.deepEqual(copy(h.editor.getSnapshot().draft.manualModels), []);
  assert.equal(h.editor.getSnapshot().draft.defaultModel, undefined);
  assert.equal(h.editor.getSnapshot().dirty, false); assert.equal(h.mutations.length, 0);
  field('effort').props.onChange({ target: { value: plugin.effortKey('high') } });
  button('confirmAdd').props.onClick();
  assert.deepEqual(copy(h.editor.getSnapshot().draft.manualModels), [target('m', 'high')]);
  assert.equal(h.editor.getSnapshot().draft.defaultModel, undefined);
  assert.equal(await h.editor.save(), true);
  assert.deepEqual(h.current().user.ui.configs[0].manualModels, [target('m', 'high')]);
  assert.equal(h.mutations.length, 1); catalog.dispose(); h.dispose();
});

test('English dictionary has complete label coverage without Chinese fallback', () => {
  assert.deepEqual(Object.keys(plugin.dictionaries.en).sort(), Object.keys(plugin.dictionaries.zh).sort());
  for (const [key, value] of Object.entries(plugin.dictionaries.en)) assert.doesNotMatch(value, /[\u3400-\u9fff]/, key);
});

test('all four metadata locales identify ui as the single configuration entry', async () => {
  const locales = {};
  for (const language of ['zh', 'zh-CN', 'en', 'en-US']) {
    const dictionary = JSON.parse(await readFile(new URL('../locale/' + language + '.json', import.meta.url), 'utf8'));
    locales[language] = dictionary;
    assert.deepEqual(Object.keys(dictionary.config).sort(), ['auditFile', 'ui']);
    if (language.startsWith('zh')) assert.match(dictionary.config.ui, /规范入口 ui/);
    else assert.match(dictionary.config.ui, /canonical ui entry/);
  }
  assert.deepEqual(locales.zh, locales['zh-CN']); assert.deepEqual(locales.en, locales['en-US']);
});

test('overview exposes direct default, native role fields and separate shared capabilities', async () => {
  const h = host(), ui = new plugin.RouterView(), list = settings(h, ui);
  for (const key of ['activeConfig', 'defaultModel', 'advancedLink', 'modelUsage', 'capabilities', 'executionEvidence']) assert.ok(list.includes(t(key)), key);
  assert.equal(list.some(node => node?.props?.['data-candidate']), false);
  const picker = list.find(node => node?.type === 'select' && node.props['aria-label'] === t('chooseModel'));
  assert.equal(picker.props.value, plugin.modelKey(target('m')));
  assert.equal(picker.props.disabled, true);
  const effort = list.find(node => node?.type === 'select' && node.props['aria-label'] === t('effort'));
  assert.equal(effort.props.disabled, true);
  list.find(node => node?.props?.['data-role-id'] === 'review').props.onClick();
  const nodes = settings(h, ui);
  assert.equal(nodes.some(node => node?.props?.['data-lane'] || node?.type === 'fieldset' || node?.props?.style !== undefined), false);
  const name = nodes.find(node => node?.type === 'input' && node.props['aria-label'] === t('roleName'));
  assert.equal(name.props.maxLength, 120);
  name.props.onChange({ target: { value: 'Edited name' } }); assert.equal(h.editor.getSnapshot().draft.roles[0].name, 'Edited name');
  ui.go('capabilities');
  const description = settings(h, ui).find(node => node?.type === 'textarea' && node.props['aria-label'] === t('description') + ' · p / m');
  assert.equal(description.props.maxLength, 1000);
  description.props.onChange({ target: { value: 'Edited description' } });
  assert.equal(h.editor.getSnapshot().draft.capabilities[0].description, 'Edited description');
  assert.equal(await h.editor.save(), true);
  assert.equal(h.current().user.ui.capabilities[0].description, 'Edited description');
  assert.deepEqual(h.current().user.ui.configs[0].defaultModel, target('m', 'low')); h.dispose();
});

test('brief evidence warning leaves quotas audit and ordinary save behavior intact', async () => {
  const auditFile = 'C:/audit/preserved-route.jsonl', h = host({ value: { ui: wire(stored()), auditFile } }), ui = new plugin.RouterView();
  const nodes = settings(h, ui);
  assert.ok(nodes.includes(t('executionEvidence')));
  assert.equal(nodes.includes(auditFile), false); // read-only path is not an actionable setting here
  assert.equal(h.editor.getSnapshot().auditFile, auditFile);
  // Quotas live on the advanced page behind the main page's link, never on the main page itself.
  assert.equal(nodes.some(node => node?.type === 'input' && node.props['aria-label'] === t('maxActivePerModel')), false);
  nodes.find(node => node?.type === 'button' && node.props.children.includes(t('advancedLink'))).props.onClick();
  const advanced = settings(h, ui);
  assert.equal(advanced.filter(node => node?.props?.['data-router-view'] === 'advanced').length, 1);
  assert.equal(advanced.filter(node => node?.props?.['data-shared-pool'] === true).length, 0);
  assert.equal(advanced.includes(auditFile), false);
  assert.equal(advanced.filter(node => node?.type === 'input').length, 2);
  for (const [key, value] of Object.entries({ maxActivePerModel: 4, metadataTimeoutMs: 6000 })) {
    const control = advanced.find(node => node?.type === 'input' && node.props['aria-label'] === t(key));
    assert.equal(control.props.disabled, false); control.props.onChange({ target: { value: String(value) } });
    assert.equal(h.editor.getSnapshot().draft.limits[key], value);
  }
  assert.equal(await h.editor.save(), true); assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].revision, 2);
  assert.deepEqual(h.mutations[0].ops.map(op => op.path), [['ui']]);
  assert.equal(h.editor.getSnapshot().saved, true); h.dispose();
});

test('fresh profiles start from an explicitly empty draft', () => {
  for (const value of [undefined, {}, { ui: wire(plugin.emptyDraft()) }]) {
    const h = host(value === undefined ? { value: undefined } : { value }), state = h.editor.getSnapshot();
    assert.deepEqual(copy(state.draft), copy(plugin.emptyDraft()));
    assert.equal(state.draft.enabled, false); assert.equal(state.draft.defaultModel, undefined);
    assert.equal(state.invalidSource, false); assert.equal(state.dirty, false); assert.equal(h.mutations.length, 0); h.dispose();
  }
});

test('explicit empty and fixed manual targets and default selections are preserved', () => {
  const fixed = target('fixed', 'custom');
  for (const raw of [
    { enabled: false, manualModels: [] },
    { enabled: false, manualModels: [fixed] },
    { enabled: true, manualModels: [target('extra')], defaultModel: fixed }
  ]) {
    const h = host({ value: { ui: wire(raw) } }), draft = h.editor.getSnapshot().draft;
    assert.deepEqual(copy(draft.manualModels), raw.manualModels);
    assert.deepEqual(draft.defaultModel && copy(draft.defaultModel), raw.defaultModel);
    assert.equal(h.editor.getSnapshot().dirty, false);
    assert.equal(Object.hasOwn(h.editor.getSnapshot().configSet, 'candidates'), false);
    assert.equal(h.mutations.length, 0); h.dispose();
  }
});

test('invalid sources never become editable drafts', () => {
  for (const original of [{ unexpected: [] }, { schemaVersion: 0 }, { schemaVersion: 3, candidates: 'invalid' }]) {
    const h = host({ value: { ui: original } });
    assert.deepEqual(copy(h.editor.getSnapshot().draft), copy(plugin.emptyDraft()));
    assert.equal(h.editor.getSnapshot().invalidSource, true); h.dispose();
  }
});

test('normalizeAckUi preserves invalid sources and does not treat legacy sources as v7 receipts', () => {
  assert.deepEqual(copy(plugin.normalizeAckUi({})), {});
  assert.deepEqual(copy(plugin.normalizeAckUi({ schemaVersion: 0 })), { schemaVersion: 0 });
  assert.deepEqual(copy(plugin.normalizeAckUi({ schemaVersion: 3, candidates: [], extra: true })), { schemaVersion: 3, candidates: [], extra: true });
  assert.equal(plugin.normalizeAckUi(null), null);
  const legitimate = legacyPreset({ candidates: [{ id: 'fast', name: 'Fast', ...target('m', 'low') }], defaultCandidateId: 'fast' });
  assert.equal(plugin.normalizeAckUi(legitimate).schemaVersion, 6);
  const malformedV7 = { ...wire(stored()), configs: [{ id: 'config-1', name: t('initialConfig'), overrides: [] }] };
  assert.deepEqual(copy(plugin.normalizeAckUi(malformedV7)), malformedV7);
});

test('v6 is read without writes; first actual edit persists complete v7 bindings and archived descriptions', async () => {
  const legacy = legacyPreset({ enabled: true, candidates: [
    { id: 'fast', name: 'Formatting', ...target('m', 'low'), description: 'Short changes' },
    { id: 'deep', name: 'Review thoroughly', ...target('m', 'high'), description: 'Long reviews' },
    { id: 'extra', name: 'Extra model', ...target('extra') }
  ], defaultCandidateId: 'fast' }, 'Work');
  legacy.configs[0].roles = [{ id: 'review', name: 'Review', levels: [{ name: 'Hard', criteria: 'Cross-module', candidateId: 'deep' }] }];
  legacy.configs.push({ id: 'alternate', name: 'Alternate', candidates: [
    { id: 'same', name: 'Alternate formatting', ...target('m', 'high'), description: 'Short changes' }
  ], defaultCandidateId: 'same' });
  const expected = { schemaVersion: 7, enabled: true, activeConfigId: 'config-1', limits: copy(plugin.emptyDraft().limits), configs: [
    { id: 'config-1', name: 'Work', defaultModel: target('m', 'low'),
      roles: [{ id: 'review', name: 'Review', levels: [{ name: 'Hard', criteria: 'Cross-module', ...target('m', 'high') }] }], manualModels: [target('extra')] },
    { id: 'alternate', name: 'Alternate', defaultModel: target('m', 'high') }
  ], capabilities: [
    { provider: 'p', model: 'm', description: '', sources: [
      { presetId: 'config-1', presetName: 'Work', id: 'fast', name: 'Formatting', effort: 'low', description: 'Short changes' },
      { presetId: 'config-1', presetName: 'Work', id: 'deep', name: 'Review thoroughly', effort: 'high', description: 'Long reviews' },
      { presetId: 'alternate', presetName: 'Alternate', id: 'same', name: 'Alternate formatting', effort: 'high', description: 'Short changes' }
    ] },
    { provider: 'p', model: 'extra', description: '', sources: [{ presetId: 'config-1', presetName: 'Work', id: 'extra', name: 'Extra model', effort: null }] }
  ] };
  const document = { ui: legacy }, h = host({ user: copy(document), value: copy(document) }), view = new plugin.RouterView();
  assert.equal(h.editor.getSnapshot().migrationPending, true);
  assert.deepEqual(copy(h.editor.getSnapshot().configSet), expected);
  await h.editor.reload();
  assert.equal(h.editor.edit(next => { next.roles[0].name = 'Review'; }), false);
  assert.equal(await h.editor.save(), false);
  assert.deepEqual(h.current().user, document); assert.equal(h.mutations.length, 0);
  view.go('capabilities');
  const capability = () => settings(h, view).find(node => node?.type === 'textarea' && node.props['aria-label'] === t('description') + ' · p / m');
  const archived = flatten(settings(h, view).find(node => node?.props?.['data-archived-sources']));
  assert.ok(archived.some(node => typeof node === 'string' && node.includes('Alternate formatting')));
  assert.ok(archived.includes('Long reviews'));
  assert.equal(archived.some(node => node?.type === 'input' || node?.type === 'textarea'), false);
  assert.equal(capability().props.value, '', 'conflicting legacy notes are not assigned globally');
  h.editor.edit(next => { next.capabilities[0].sources[0].description = 'Alter archive'; });
  assert.equal(await h.editor.save(), false);
  assert.deepEqual(h.current().user, document); assert.equal(h.mutations.length, 0);
  h.editor.edit(next => { next.capabilities[0].sources[0].description = 'Short changes'; });
  capability().props.onChange({ target: { value: 'Agree on shared guidance' } });
  expected.capabilities[0].description = 'Agree on shared guidance';
  assert.equal(await h.editor.save(), true);
  assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].revision, 2);
  assert.deepEqual(h.mutations[0].ops, [{ op: 'set', path: ['ui'], value: expected }]);
  assert.equal(h.editor.getSnapshot().migrationPending, false);
  assert.equal(h.editor.getSnapshot().saved, true);
  assert.equal(await h.editor.switchConfig('alternate'), true);
  view.go('capabilities');
  assert.equal(h.editor.getSnapshot().draft.defaultModel.effort, 'high');
  assert.equal(capability().props.value, 'Agree on shared guidance');
  assert.deepEqual(h.current().user.ui.capabilities, expected.capabilities);
  assert.equal(h.mutations.length, 2); h.dispose();
});

test('an empty effective ui:{} never acknowledges an empty v7 write as live', async () => {
  const h = host({ value: {} });
  h.editor.edit(next => { next.limits.maxActivePerModel = 16; });
  const desired = wire({ ...copy(h.editor.getSnapshot().draft), manualModels: undefined });
  h.ctx.remote.settings.mutate = async (ns, ops, revision) => {
    h.mutations.push({ ns, ops: copy(ops), revision });
    h.queue({ status: 'ready', writable: true, revision: 3, user: { ui: desired }, value: { ui: {} } });
    return { ok: true, value: { revision: 3 } };
  };
  assert.equal(await h.editor.save(), false);
  assert.equal(h.editor.getSnapshot().saved, false);
  assert.equal(h.editor.getSnapshot().savedButNotLive, true);
  assert.equal(h.editor.getSnapshot().receiptUnverified, false);
  assert.deepEqual(h.mutations[0].ops[0].value, desired); h.dispose();
});

test('draft validation enforces exact fixed targets without inherited sources', () => {
  const valid = stored(); assert.equal(plugin.validDraft(valid), true);
  valid.defaultModel.effort = 'saved-custom'; assert.equal(plugin.validDraft(valid), true);
  valid.defaultModel.effort = null; assert.equal(plugin.validDraft(valid), true);
  for (const change of [
    candidate => { candidate.provider = ''; }, candidate => { candidate.model = ''; },
    candidate => { candidate.provider = undefined; }, candidate => { candidate.unexpected = true; },
    candidate => { candidate.effort = 'default'; }, candidate => { candidate.effort = ''; },
    candidate => { candidate.effort = undefined; }, candidate => { candidate.name = ''; }
  ]) {
    const invalid = stored(); change(invalid.defaultModel); assert.equal(plugin.validDraft(invalid), false);
  }
  for (const change of [
    ui => { ui.manualModels[1] = { ...ui.manualModels[0] }; },
    ui => { ui.enabled = true; delete ui.defaultModel; },
    ui => { ui.defaultModel = 'missing'; },
    ui => { ui.enabled = 'true'; }, ui => { ui.schemaVersion = 2; },
    ui => { ui.limits.maxActivePerModel = 0; },
    ui => { ui.limits.maxPendingStarts = 1; },
    ui => { ui.limits.maxCreationsPerParent = 1; },
    ui => { ui.extra = true; },
    ui => { ui.manualModels[0].extra = []; },
    ui => { ui.limits.unknown = 5; },
    ui => { ui.unexpected = []; },
    ui => { ui.manualModels = Array.from({ length: 129 }, (_, i) => target('m-' + i)); },
    ui => { ui.capabilities.push({ ...ui.capabilities[0] }); },
    ui => { ui.capabilities[0].description = 'x'.repeat(1001); },
    ui => { ui.roles[0].levels[0].candidateId = 'legacy'; }
  ]) {
    const invalid = stored(); change(invalid); assert.equal(plugin.validDraft(invalid), false);
  }
});

test('direct target drafts persist exactly across CAS and effective-route verification', async () => {
  for (const changed of [false, true]) {
    const h = host({ value: {} }); seed(h.editor);
    const desired = wire(h.editor.getSnapshot().draft);
    h.ctx.remote.settings.mutate = async (ns, ops, revision) => {
      h.mutations.push({ ns, ops: copy(ops), revision }); const effective = copy(desired);
      if (changed) effective.configs[0].defaultModel.effort = 'higher-layer';
      h.queue({ status: 'ready', writable: true, revision: 3, user: { ui: desired }, value: { ui: effective } });
      return { ok: true };
    };
    assert.equal(await h.editor.save(), !changed); assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].revision, 2);
    assert.deepEqual(h.mutations[0].ops[0].value, desired);
    assert.equal(h.editor.getSnapshot().savedButNotLive, changed);
    const [preset] = h.mutations[0].ops[0].value.configs;
    assert.ok([preset.defaultModel, ...preset.manualModels].every(item => typeof item.provider === 'string' && typeof item.model === 'string'));
    h.dispose();
  }
});
