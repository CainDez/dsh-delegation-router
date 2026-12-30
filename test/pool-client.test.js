import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { normalizeConfigSets } from '../src/config.js';
import { catalogDescriptors } from '../src/catalog-remote.js';
import { singlePool, target } from './pool-fixture.js';

// Use the same native settings callbacks and isolated module loader as
// settings-client.test.js. No browser, profile, adapters or service are opened.
let entry;
vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), { AbortController,
  window: { __ModuleLoader__: { load: value => { entry = value; } }, confirm: () => assert.fail('no popups') } });
const plugin = entry.factory(() => ({
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useSyncExternalStore: (_, get) => get(), useRef: current => ({ current }), useEffect() {}
}));
const copy = value => JSON.parse(JSON.stringify(value));
const ok = value => ({ ok: true, value });
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const low = target('worker', 'low'), high = target('worker', 'high'), plain = target('plain'), other = target('other', 'exact');
const change = (node, value) => node.props.onChange({ target: { value } });
const identity = row => JSON.stringify([row.provider, row.model, row.effort]);
const catalog = { groups: [{ id: 'p', name: 'Provider', models: [
  { id: 'worker', contextWindow: 4096, inputModalities: ['text'], token: 'not-for-ui', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } },
  { id: 'plain' }, { id: 'other', reasoning: { efforts: [{ id: 'exact' }] } }
] }], failures: [], health: { service: 'mounted', enabled: true, configuration: 'valid', nativeDefault: null,
  allowedRoutes: [{ provider: 'p', model: 'worker' }], authorization: 'allowlist' } };
function twoPools() {
  const ui = singlePool({ enabled: true, targets: [low, high, { ...plain, enabled: false }],
    capabilities: [{ provider: 'p', model: 'worker', description: 'Handwritten' }] }, 'First');
  ui.configs.push({ id: 'pool-2', name: 'Second', pool: { preference: 'quality', targets: copy([other, low, plain]) } });
  return ui;
}
function pooled() {
  const ui = twoPools();
  ui.activeConfigId = 'work';
  ui.configs.push({ id: 'work', name: 'Pool', pool: { preference: 'balanced', targets: [low, high, plain, { ...other, enabled: false }] } });
  return ui;
}
const proposal = (model = 'worker') => ({ provider: 'p', model, generated: 'Proposed ' + model, basis: 'Model metadata' });
const history = () => ({ records: [{ ...high, id: 'r1', time: 1700000000000, outcome: 'partial', lesson: 'Check tests', tags: ['review'], disabled: false,
  usage: { inputTokens: 200, outputTokens: 40, cacheReadTokens: 0 }, estimatedCost: { amount: 0.05, currency: 'USD' } }],
  suggestions: [{ ...high, kind: 'review', count: 3 }] });
function flatten(node) {
  if (node == null || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node !== 'object') return [node];
  if (typeof node.type === 'function') return flatten(node.type(node.props));
  return [node, ...flatten(node.props.children)];
}
function setup(context, initial = pooled(), language = 'en') {
  const t = key => {
    assert.ok(Object.hasOwn(plugin.dictionaries[language], key), 'missing translation: ' + key);
    return plugin.dictionaries[language][key];
  };
  const document = initial ? { ui: copy(initial), auditFile: 'D:/keep.jsonl' } : {};
  let host = { status: 'ready', writable: true, revision: 4, value: document, user: copy(document) };
  const listeners = new Set(), timers = new Set(), requests = [], writes = [], signals = [];
  const h = { t, writes, requests, signals, timers, saved: () => host.user.ui,
    change(patch, notify = true) { host = { ...host, ...patch }; if (notify) for (const fn of listeners) fn(); },
    replace(ui) { h.change({ revision: host.revision + 1, user: { ui }, value: { ui: copy(ui) } }); },
    mutate(ui) { h.replace(ui); return ok({}); },
    invoke() { return ok(history()); },
    async flush() {
      assert.equal(timers.size, 1); const [fn] = timers; timers.clear(); fn();
      for (let i = 0; i < 20 && h.state().saving; i++) await Promise.resolve();
      assert.equal(h.state().saving, false);
    }
  };
  const form = { getSnapshot: () => host, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const remote = { poolData(request, signal) { requests.push(copy(request)); signals.push(signal); return h.invoke(copy(request)); } };
  const ctx = { configForms: { get: () => form, describe: () => ({ async load() {} }) },
    get: key => { assert.equal(key, 'remote:delegationRouter'); return remote; },
    remote: { settings: { async mutate(ns, ops, revision) {
      assert.equal(ns, 'delegation-router'); assert.equal(ops.length, 1); assert.equal(ops[0].op, 'set'); assert.deepEqual(copy(ops[0].path), ['ui']);
      assert.equal(revision, host.revision); const value = copy(ops[0].value); normalizeConfigSets(value); writes.push(value); return h.mutate(value);
    } } } };
  h.editor = new plugin.RouterEditor(ctx, t, { setTimeout(fn, ms) { assert.equal(ms, 600); timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); } });
  h.state = h.editor.getSnapshot;
  h.ui = new plugin.RouterView();
  h.catalog = new plugin.ModelCatalog(ctx);
  h.catalog.publish({ status: 'ready', ...plugin.normalizeCatalog(catalog), health: catalog.health });
  h.render = () => plugin.RouterSettings({ editor: h.editor, ui: h.ui, catalog: h.catalog, t });
  h.nodes = () => flatten(h.render());
  h.all = attr => h.nodes().filter(node => node?.props?.[attr] !== undefined);
  h.section = (attr, value) => flatten(h.nodes().find(node => node?.props?.[attr] === value));
  h.field = (key, nodes = h.nodes()) => nodes.find(node => node?.props?.['aria-label'] === t(key));
  h.button = (key, nodes = h.nodes()) => nodes.find(node => node?.type === 'button' && node.props.children.includes(t(key)));
  h.click = (key, nodes) => {
    const button = h.button(key, nodes); assert.ok(button, key); assert.ok(!button.props.disabled, key); return button.props.onClick();
  };
  h.fill = (key, value) => h.field(key).props.onChange({ target: { value } });
  h.option = label => h.nodes().find(node => node?.props?.type === 'checkbox' && node.props['aria-label'] === label);
  h.source = () => h.field('poolSource');
  h.sourceOptions = () => flatten(h.source()).filter(node => node?.type === 'option');
  h.previewTargets = () => h.all('data-pool-preview-target').map(node => node.props['data-pool-preview-target']);
  h.row = row => h.section('data-pool-target', identity(row));
  h.area = () => h.nodes().find(node => node?.type === 'textarea');
  h.choose = row => h.fill('chooseModel', plugin.modelKey(row));
  h.create = () => { h.click('managePresetOps'); h.click('poolCreate'); };
  context.after(() => { h.ui.cancelPoolRequest(); h.editor.dispose(); h.catalog.dispose(); });
  return h;
}

test('a fresh profile opens an empty pool and cannot enable routing until a verified target is added', async context => {
  const h = setup(context, null, 'zh');
  assert.equal(h.all('data-pool-home').length, 1); assert.equal(h.all('data-pool-target').length, 0);
  assert.equal(h.saved(), undefined); assert.deepEqual(copy(h.state().draft), copy(plugin.emptyDraft()));
  const toggle = h.field('enabled'); assert.equal(toggle.props.disabled, true); toggle.props.onClick();
  assert.equal(h.state().dirty, false); assert.equal(await h.editor.save(), false);
  h.choose(low); assert.equal(h.button('poolAdd').props.disabled, true);
  h.fill('effort', plugin.effortKey('high')); assert.equal(h.timers.size, 0); assert.equal(h.writes.length, 0);
  h.click('poolAdd'); await h.flush();
  assert.equal(h.writes.length, 1); assert.equal(h.saved().enabled, false); assert.equal(h.saved().activeConfigId, 'pool-1');
  assert.deepEqual(h.saved().configs, singlePool({ targets: [high] }, '默认模型池').configs);
  assert.equal(h.field('enabled').props.disabled, false); assert.equal(h.requests.length, 0);
});

test('creating the first named pool reuses the unsaved placeholder and offers no phantom copy', async context => {
  const h = setup(context, null); h.click('managePresetOps');
  assert.equal(h.button('copyConfig'), undefined); h.click('poolCreate');
  assert.equal(h.source().props.disabled, true);
  assert.deepEqual(h.sourceOptions().map(option => [option.props.value, ...option.props.children]), [['', h.t('poolSourceBlank')]]);
  change(h.source(), 'pool-1'); assert.equal(h.source().props.value, '');
  h.fill('poolNewName', 'My first pool');
  h.choose(plain); h.click('poolAdd'); assert.equal(h.all('data-pool-preview-target').length, 1);
  assert.equal(h.button('poolRemove').props['aria-label'], h.t('poolRemove') + ' · p / plain / ' + h.t('noEffortLabel'));
  assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0); await h.click('poolConfirmCreate');
  assert.equal(h.writes.length, 1); assert.equal(h.saved().enabled, false); assert.equal(h.saved().configs.length, 1);
  const [row] = h.saved().configs; assert.equal(row.id, 'pool-1'); assert.equal(row.name, 'My first pool');
  assert.equal(h.saved().activeConfigId, row.id); assert.deepEqual(row.pool.targets, [plain]);
  h.click('managePresetOps'); assert.ok(h.button('copyConfig'));
});

test('captured pool controls cannot cross a reconnect, an ABA switch or a same-revision write lock', async context => {
  const h = setup(context, twoPools());
  const oldInput = h.field('poolInstruction'), oldPicker = h.field('chooseModel');
  const useStale = () => {
    oldInput.props.onCompositionStart(); change(oldInput, 'Stale'); change(oldPicker, plugin.modelKey(other));
    assert.equal(h.editor.composing, false); assert.equal(h.state().dirty, false); assert.equal(h.timers.size, 0);
    assert.equal(h.field('chooseModel').props.value, '');
  };
  h.change({ writable: false }, false); useStale(); h.change({ writable: true });
  for (const id of ['pool-2', 'pool-1']) { assert.equal(await h.editor.switchConfig(id), true); useStale(); }
  const input = h.field('poolInstruction'); await h.editor.resetConnection(); change(input, 'After reset');
  assert.equal(h.state().dirty, false); assert.equal(h.timers.size, 0); assert.equal(h.writes.length, 2);
});

test('copy preview defaults to the current pool and copies only the chosen pool on confirmation', async context => {
  const initial = twoPools();
  Object.assign(initial.configs[1].pool, { experience: true, retentionDays: 42, instruction: 'Check outputs' });
  Object.assign(initial.configs[1].pool.targets[0], { billing: 'api', cost: 'low', pricing: { currency: 'USD', input: 1, output: 2 }, note: 'Compare costs' });
  const h = setup(context, initial); h.create();
  const oldSource = h.source(), stale = h.button('poolConfirmCreate');
  assert.equal(oldSource.type, 'select'); assert.ok(!oldSource.props.multiple); assert.equal(oldSource.props.value, 'pool-1');
  assert.deepEqual(h.sourceOptions().map(node => node.props.value), ['', 'pool-1', 'pool-2']);
  assert.deepEqual(h.previewTargets(), [low, high, plain].map(identity)); assert.ok(h.nodes().includes(h.t('poolExcluded')));
  for (const invalid of [['pool-1', 'pool-2'], 'pool-1,pool-2', 'missing']) change(oldSource, invalid);
  assert.equal(h.source().props.value, 'pool-1');
  change(oldSource, 'pool-2'); assert.equal(h.source().props.value, 'pool-2');
  change(oldSource, ''); await stale.props.onClick(); // old source and confirm controls refer to the previous preview
  assert.equal(h.source().props.value, 'pool-2'); assert.deepEqual(h.previewTargets(), [other, low, plain].map(identity));
  assert.ok(h.nodes().includes(h.t('poolNewTarget'))); assert.ok(!h.nodes().includes(h.t('poolExcluded')));
  h.click('back'); assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0);
  h.click('poolCreate'); h.fill('poolSource', '');
  assert.deepEqual(h.previewTargets(), []); assert.equal(h.button('poolConfirmCreate').props.disabled, true);
  assert.ok(h.nodes().includes(h.t('poolNeedsModel')));
  assert.ok(h.nodes().some(row => typeof row === 'string' && row.includes(h.t('poolOmitted'))));
  h.fill('poolSource', 'pool-2');
  h.fill('poolNewName', 'SECOND'); assert.equal(h.button('poolConfirmCreate').props.disabled, true);
  h.fill('poolNewName', 'My pool'); await h.click('poolConfirmCreate');
  assert.equal(h.saved().schemaVersion, 8); assert.equal(h.saved().enabled, true); assert.equal(h.writes.length, 1);
  assert.deepEqual(h.saved().configs.slice(0, 2), initial.configs); assert.deepEqual(h.saved().capabilities, initial.capabilities);
  const added = h.saved().configs[2]; assert.equal(h.saved().activeConfigId, added.id);
  assert.deepEqual(Object.keys(added).sort(), ['id', 'name', 'pool']);
  const source = initial.configs[1].pool;
  assert.deepEqual(added.pool, { ...source, targets: source.targets.map(row => ({ ...row, enabled: true })) });
  assert.equal(await h.editor.switchConfig('pool-1'), true); assert.equal(h.all('data-pool-home').length, 1);
  assert.equal(h.all('data-pool-target').length, 3); assert.equal(await h.editor.switchConfig(added.id), true);
  assert.deepEqual(h.saved().configs.slice(0, 2), initial.configs);
});

test('an existing profile can create a blank active pool while routing is off', async context => {
  const initial = twoPools(); initial.enabled = false;
  const h = setup(context, initial, 'zh'); h.create();
  assert.equal(h.source().props.value, 'pool-1');
  assert.ok(h.sourceOptions()[0].props.children.includes(h.t('poolSourceBlank')));
  h.fill('poolSource', ''); assert.deepEqual(h.previewTargets(), []);
  assert.ok(h.nodes().includes(h.t('poolEmpty'))); assert.ok(h.nodes().includes(h.t('poolAfterOff')));
  assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0); await h.click('poolConfirmCreate');
  assert.equal(h.writes.length, 1); assert.equal(h.saved().enabled, false);
  assert.deepEqual(h.saved().configs.slice(0, 2), initial.configs);
  const added = h.saved().configs[2]; assert.equal(h.saved().activeConfigId, added.id);
  assert.deepEqual(added.pool, { targets: [], preference: 'balanced', experience: false, retentionDays: 90 });
});

test('pool creation keeps shared notes and activates only after a matching host receipt', async context => {
  const initial = twoPools(), h = setup(context, initial), gate = deferred();
  h.create(); const old = h.button('poolConfirmCreate');
  h.mutate = () => gate.promise;
  const pending = old.props.onClick(); await old.props.onClick(); assert.equal(h.writes.length, 1);
  assert.equal(h.state().configSet.activeConfigId, 'pool-1'); assert.equal(h.all('data-pool-home').length, 0);
  gate.resolve(ok({})); await pending; assert.equal(h.state().receiptUnverified, true);
  assert.equal(h.button('poolConfirmCreate').props.disabled, true); assert.deepEqual(h.saved(), initial);
  h.replace(h.writes[0]); assert.equal(h.all('data-pool-home').length, 1);
  assert.deepEqual(h.saved().configs.slice(0, 2), initial.configs); assert.deepEqual(h.saved().capabilities, initial.capabilities);
  assert.equal(h.saved().activeConfigId, h.saved().configs[2].id); assert.equal(h.saved().configs[2].pool.targets[2].enabled, false);
});

test('create preview controls cannot cross a write lock or a switch back to the same pool', async context => {
  const h = setup(context, twoPools()); h.create();
  const source = h.source(), confirm = h.button('poolConfirmCreate'), before = h.ui.getSnapshot();
  h.change({ writable: false }, false);
  change(source, 'pool-2'); await confirm.props.onClick();
  assert.equal(h.ui.getSnapshot(), before); assert.equal(h.writes.length, 0);
  h.change({ writable: true }); change(source, 'pool-2'); assert.equal(h.source().props.value, 'pool-2');
  const lockedSource = h.source(), lockedConfirm = h.button('poolConfirmCreate'), pending = h.ui.getSnapshot();
  assert.equal(await h.editor.switchConfig('pool-2'), true); assert.equal(await h.editor.switchConfig('pool-1'), true);
  change(lockedSource, ''); await lockedConfirm.props.onClick();
  assert.equal(h.ui.getSnapshot(), pending); assert.equal(h.writes.length, 2); assert.equal(h.timers.size, 0);
  assert.equal(h.saved().configs.length, 2); assert.equal(h.all('data-pool-preview').length, 0);
});

test('removing the selected copy source externally invalidates the preview without retargeting it', async context => {
  const h = setup(context, twoPools()); h.create(); h.fill('poolSource', 'pool-2');
  const source = h.source(), confirm = h.button('poolConfirmCreate'), pending = h.ui.getSnapshot();
  const latest = twoPools(); latest.configs.pop();
  const document = { ui: latest, auditFile: 'D:/keep.jsonl' };
  h.change({ user: document, value: copy(document) }, false); // no notification or revision change yet
  change(source, 'pool-1'); await confirm.props.onClick();
  assert.equal(h.ui.getSnapshot(), pending); assert.deepEqual(h.writes, []);
  h.change({});
  assert.equal(h.all('data-pool-home').length, 1); assert.equal(h.source(), undefined);
  assert.ok(!h.nodes().includes(h.t('poolInvalid')));
  await confirm.props.onClick(); assert.deepEqual(h.writes, []); assert.deepEqual(h.saved(), latest);
});

test('changing the copy source resets target toggles but preserves manually added combinations', async context => {
  const initial = twoPools(), h = setup(context, initial); h.create();
  const option = row => h.section('data-pool-preview-target', identity(row)).find(node => node?.props?.type === 'checkbox');
  h.choose(other); h.fill('effort', plugin.effortKey('exact')); h.click('poolAdd');
  option(low).props.onChange(); assert.equal(option(low).props.checked, false);
  h.fill('poolSource', 'pool-2'); assert.equal(option(low).props.checked, true);
  assert.deepEqual(h.previewTargets(), [other, low, plain].map(identity));
  h.fill('poolSource', ''); assert.deepEqual(h.previewTargets(), [identity(other)]);
  assert.ok(h.button('poolRemove')); assert.equal(option(other).props.checked, true);
  h.fill('poolSource', 'pool-1'); assert.equal(option(plain).props.checked, false);
  option(high).props.onChange(); assert.equal(option(low).props.checked, true); assert.equal(option(high).props.checked, false);
  assert.equal(h.timers.size, 0); assert.equal(h.writes.length, 0); await h.click('poolConfirmCreate');
  assert.deepEqual(h.saved().configs[2].pool.targets, [{ ...low, enabled: true }, { ...high, enabled: false }, { ...plain, enabled: false }, other]);
  assert.deepEqual(h.saved().configs.slice(0, 2), initial.configs);
});

test('switching to a full source warns about retained additions without saving or dropping them', async context => {
  const initial = twoPools();
  initial.configs[1].pool.targets = Array.from({ length: 4096 }, (_, i) => target('model-' + i));
  const h = setup(context, initial); h.create();
  h.choose(other); h.fill('effort', plugin.effortKey('exact')); h.click('poolAdd');
  h.fill('poolSource', 'pool-2');
  const nodes = h.nodes(), confirm = h.button('poolConfirmCreate', nodes);
  assert.ok(nodes.some(node => node?.props?.role === 'alert' && node.props.children.includes(h.t('poolCopyOverflow'))));
  assert.equal(confirm.props.disabled, true); await confirm.props.onClick();
  h.fill('poolSource', ''); assert.deepEqual(h.previewTargets(), [identity(other)]);
  h.click('poolRemove'); assert.deepEqual(h.previewTargets(), []);
  assert.deepEqual(h.writes, []); assert.equal(h.timers.size, 0);
});

test('pool costs, IME, prices, preferences and retention use the shared 600 ms autosave with no legacy fields', async context => {
  const initial = pooled(), h = setup(context, initial);
  assert.equal(h.all('data-pool-model').length, 3); assert.equal(h.all('data-pool-target').length, 4);
  assert.ok(h.nodes().some(row => typeof row === 'string' && row.includes('4096') && row.includes(h.t('poolText'))));
  assert.doesNotMatch(JSON.stringify(h.catalog.getSnapshot()), /not-for-ui/);
  h.click('poolCostEdit', h.row(high)); h.fill('poolBilling', 'api'); h.fill('poolCost', 'low');
  h.field('poolNote').props.onCompositionStart(); h.fill('poolNote', 'Check outputs'); assert.equal(h.timers.size, 0);
  h.field('poolNote').props.onCompositionEnd(); assert.equal(h.timers.size, 1);
  h.click('poolAddPrice'); assert.equal(h.timers.size, 0); assert.ok(h.nodes().includes(h.t('poolPriceInvalid')));
  h.fill('poolCurrency', 'usd'); h.fill('price_input', '1.5'); h.fill('price_output', '-1'); assert.equal(h.timers.size, 0);
  h.fill('price_output', '3'); h.fill('price_cacheRead', '0'); h.fill('price_cacheWrite', '0.5');
  h.fill('poolPreference', 'custom'); h.fill('poolInstruction', 'Prefer concise answers');
  h.field('poolExperience').props.onClick(); h.fill('poolDays', '366'); assert.equal(h.timers.size, 0);
  h.fill('poolDays', '30'); assert.equal(h.button('poolDraft').props.disabled, true); assert.equal(h.button('poolHistory').props.disabled, true);
  await h.flush(); assert.equal(h.writes.length, 1);
  const pool = h.saved().configs[2].pool;
  assert.deepEqual(pool, { preference: 'custom', instruction: 'Prefer concise answers', experience: true, retentionDays: 30,
    targets: [low, { ...high, note: 'Check outputs', billing: 'api', cost: 'low', pricing: { currency: 'USD', input: 1.5, output: 3, cacheRead: 0, cacheWrite: 0.5 } }, plain, { ...other, enabled: false }] });
  assert.deepEqual(h.saved().configs.slice(0, 2), initial.configs.slice(0, 2)); assert.deepEqual(h.saved().capabilities, initial.capabilities);
  assert.deepEqual(Object.keys(h.saved().configs[2]).sort(), ['id', 'name', 'pool']);
  h.click('poolClearPrice'); await h.flush(); assert.equal(h.saved().configs[2].pool.targets[1].pricing, undefined);
});

test('catalog additions, exact removals and switches cannot disable the last route or use stale callbacks', async context => {
  const initial = pooled(); initial.configs[2].pool.targets = [low]; const h = setup(context, initial);
  const toggle = row => h.row(row).find(node => node?.props?.role === 'switch');
  assert.equal(toggle(low).props.disabled, true); toggle(low).props.onClick(); assert.equal(h.timers.size, 0);
  h.fill('chooseModel', plugin.modelKey(low)); h.fill('effort', plugin.effortKey('low')); assert.equal(h.button('poolAdd').props.disabled, true);
  h.fill('effort', plugin.effortKey('high')); const add = h.button('poolAdd');
  h.catalog.publish({ ...h.catalog.getSnapshot() }); add.props.onClick(); assert.equal(h.timers.size, 0);
  h.click('poolAdd'); await h.flush(); assert.deepEqual(h.saved().configs[2].pool.targets, [low, high]);
  toggle(high).props.onClick(); await h.flush(); assert.equal(toggle(low).props.disabled, true);
  h.click('poolRemove', h.row(high)); const stale = h.button('confirmDeleteConfig'); h.click('cancelDeleteConfig'); stale.props.onClick();
  assert.equal(h.timers.size, 0); h.click('poolRemove', h.row(high)); h.click('confirmDeleteConfig'); await h.flush();
  assert.deepEqual(h.saved().configs[2].pool.targets, [low]);
});

test('metadata drafts are scoped by model, edited locally and applied only to checked generated layers', async context => {
  const initial = pooled(), h = setup(context, initial, 'zh');
  h.invoke = () => ok({ drafts: [proposal(), proposal('plain')] });
  h.click('poolDraft'); assert.equal(h.requests.length, 0); assert.equal(h.field('poolMethod').props.value, 'offline');
  await h.click('poolGenerate'); assert.deepEqual(h.requests, [{ action: 'draft', activeConfigId: 'work', revision: 4, language: 'zh', targets: [low, high, plain] }]);
  assert.equal(h.all('data-pool-draft').length, 2); assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0);
  h.option('p / plain').props.onChange(); const stale = h.button('poolAdopt');
  const draft = () => h.nodes().find(row => row?.type === 'textarea');
  draft().props.onChange({ target: { value: ' invalid' } }); assert.equal(h.button('poolAdopt').props.disabled, true);
  draft().props.onChange({ target: { value: 'Reviewed by owner' } }); stale.props.onClick(); assert.equal(h.timers.size, 0);
  h.click('poolAdopt'); assert.equal(h.writes.length, 0); await h.flush();
  assert.deepEqual(h.saved().capabilities, [{ ...initial.capabilities[0], generated: 'Reviewed by owner', basis: 'Model metadata' }]);
  h.click('poolRemoveGenerated'); await h.flush();
  assert.deepEqual(h.saved().capabilities, initial.capabilities);
});

test('AI drafting needs explicit model, effort and click; failure remains local and never retries, reselects or leaks diagnostics', async context => {
  const h = setup(context); h.invoke = () => ({ ok: false, error: { details: { code: 'DRAFT_AUTHORIZATION' }, message: 'private transport detail' } });
  h.click('poolDraft'); h.fill('poolMethod', 'ai'); assert.ok(h.nodes().includes(h.t('poolAIHint')));
  assert.equal(h.field('poolGenerator').props.value, ''); assert.equal(h.button('poolGenerateAI').props.disabled, true);
  h.fill('poolGenerator', identity(other)); assert.equal(h.field('poolGenerator').props.value, '');
  h.fill('poolGenerator', identity(high)); assert.equal(h.requests.length, 0);
  await h.click('poolGenerateAI'); assert.deepEqual(h.requests, [{ action: 'draft', activeConfigId: 'work', revision: 4, targets: [low, high, plain], generator: high, language: 'en' }]);
  assert.ok(h.nodes().includes(h.t('DRAFT_AUTHORIZATION'))); assert.doesNotMatch(JSON.stringify(h.nodes()), /private transport detail/);
  h.click('back'); h.click('poolDraft'); assert.equal(h.field('poolMethod').props.value, 'offline');
  assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0); assert.equal(h.requests.length, 1);
});

test('navigation, a changed host revision and a mismatched response invalidate old drafts', async context => {
  const h = setup(context); const gate = deferred(); h.invoke = () => gate.promise;
  h.click('poolDraft'); const old = h.button('poolGenerate'); const pending = old.props.onClick(); await old.props.onClick();
  assert.equal(h.requests.length, 1); h.click('back'); h.click('poolDraft'); assert.equal(h.signals[0].aborted, true);
  gate.resolve(ok({ drafts: [proposal(), proposal('plain')] })); await pending;
  assert.equal(h.all('data-pool-draft').length, 0);
  h.invoke = () => ok({ drafts: [proposal(), proposal('other')] }); await h.click('poolGenerate');
  assert.ok(h.nodes().includes(h.t('poolDraftFailed'))); assert.equal(h.all('data-pool-draft').length, 0);
  h.invoke = () => ok({ drafts: [proposal(), proposal('plain')] }); await h.click('poolGenerate');
  const accept = h.button('poolAdopt'); h.replace(pooled()); accept.props.onClick();
  assert.equal(h.all('data-pool-home').length, 1); assert.equal(h.timers.size, 0); assert.equal(h.writes.length, 0);
});

test('new catalog targets must remain verifiable at confirmation; copied pool targets survive a missing catalog', async context => {
  const h = setup(context, twoPools()); h.create(); h.choose(other);
  h.fill('effort', plugin.effortKey('exact')); h.click('poolAdd'); const confirm = h.button('poolConfirmCreate');
  h.catalog.publish({ status: 'error', groups: [], failures: [] }); await confirm.props.onClick();
  assert.equal(h.writes.length, 0); assert.equal(h.button('poolConfirmCreate').props.disabled, true);
  assert.ok(h.nodes().includes(h.t('poolCatalogChanged'))); h.click('poolRemove'); await h.click('poolConfirmCreate');
  assert.deepEqual(h.saved().configs.slice(0, 2), twoPools().configs);
  assert.deepEqual(h.saved().configs[2].pool.targets.map(identity), [low, high, plain].map(identity));
});

test('pool health aggregates only enabled grants; each model note control has a unique accessible name', context => {
  for (const lang of ['en', 'zh']) {
    const h = setup(context, pooled(), lang);
    const repo = h.catalog.getSnapshot(), health = repo.health;
    const publish = patch => h.catalog.publish({ ...repo, health: { ...health, ...patch } });
    const alert = () => h.section('data-router-health', true).includes(h.t('poolDenied'));
    assert.equal(alert(), false);
    publish({ allowedRoutes: [other] }); // The only grant in this pool is disabled.
    assert.equal(alert(), true);
    assert.match(h.all('data-router-health')[0].props.className, /is-error/);
    publish({ allowedRoutes: [{ ...other }, { provider: 'p', model: 'worker', efforts: ['max'] }] });
    assert.equal(alert(), true);
    publish({ allowedRoutes: [low] });
    assert.equal(alert(), false);
    assert.ok(h.row(low).includes(h.t('routeAllowed')));
    assert.ok(h.row(high).includes(h.t('routeDenied')));
    publish({ authorization: 'parent-only', allowedRoutes: [] });
    assert.equal(alert(), false);assert.ok(h.nodes().includes(h.t('authParent')));
    const names = h.nodes().filter(row => row?.type === 'button' && row.props.children.includes(h.t('description')))
      .map(row => row.props['aria-label']);
    assert.deepEqual(names, ['worker','plain','other'].map(model => h.t('description') + ' · p / ' + model));
    assert.equal(h.writes.length,0);
  }
});

test('generator cannot use a missing allowlist, excluded effort or cached selection from a different catalog', async context => {
  const h = setup(context); h.click('poolDraft'); h.fill('poolMethod', 'ai');
  h.fill('poolGenerator', identity(plain)); assert.equal(h.button('poolGenerateAI').props.disabled, true);
  const initial = h.catalog.getSnapshot();
  h.catalog.publish({ ...initial, health: { ...initial.health, allowedRoutes: [low] } });
  h.fill('poolGenerator', identity(high)); assert.equal(h.button('poolGenerateAI').props.disabled, true);
  h.catalog.publish(initial);
  h.fill('poolGenerator', identity(high)); const stale = h.button('poolGenerateAI');
  h.catalog.publish({ ...h.catalog.getSnapshot(), health: undefined }); await stale.props.onClick();
  assert.equal(h.button('poolGenerateAI').props.disabled, true); assert.ok(h.nodes().includes(h.t('poolNoGenerator')));
  assert.equal(h.requests.length, 0); assert.equal(h.writes.length, 0);
});

const refused = (code = 'POOL_STALE') => ({ ok: false, error: { details: { code }, message: 'private diagnostic' } });
function mirrorFor(h, refresh) {
  let snapshot = { status: 'ready', view: {}, error: null }, reads = 0;
  h.editor.mirror = { getSnapshot: () => snapshot, async ensure(options) {
    reads++; assert.deepEqual(copy(options), { refresh: true });
    snapshot = await refresh(snapshot) ?? { status: 'ready', view: {}, error: null };
  } };
  return () => reads;
}

test('experience reports an unavailable routing settings entry without reloading or replaying the request', async context => {
  for (const language of ['zh', 'en']) {
    const h = setup(context, pooled(), language);
    const reads = mirrorFor(h, () => assert.fail('must not reload settings'));
    h.invoke = () => refused('POOL_SETTINGS_UNAVAILABLE');
    await h.click('poolHistory');
    const nodes = h.nodes();
    assert.ok(nodes.some(node => node?.props?.role === 'alert' && node.props.children.includes(h.t('POOL_SETTINGS_UNAVAILABLE'))));
    assert.ok(!nodes.includes(h.t('POOL_STALE')));
    assert.doesNotMatch(JSON.stringify(nodes), /private diagnostic/);
    assert.equal(h.all('data-pool-record').length, 0);
    assert.equal(h.all('data-pool-suggestions').length, 0);
    assert.deepEqual(h.requests, [{ action: 'summary', activeConfigId: 'work', revision: 4 }]);
    assert.equal(reads(), 0); assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0);
  }
});

test('capability drafts report an unavailable routing settings entry without reloading, replaying or saving', async context => {
  for (const language of ['zh', 'en']) {
    const h = setup(context, pooled(), language);
    const reads = mirrorFor(h, () => assert.fail('must not reload settings'));
    h.invoke = () => refused('POOL_SETTINGS_UNAVAILABLE');
    h.click('poolDraft');
    h.fill('poolMethod', 'ai'); h.fill('poolGenerator', identity(high));
    await h.click('poolGenerateAI');
    const nodes = h.nodes();
    assert.ok(nodes.some(node => node?.props?.role === 'alert' && node.props.children.includes(h.t('POOL_SETTINGS_UNAVAILABLE'))));
    assert.ok(!nodes.includes(h.t('POOL_STALE')) && !nodes.includes(h.t('poolDraftStale')));
    assert.doesNotMatch(JSON.stringify(nodes), /private diagnostic/);
    assert.equal(h.all('data-pool-draft').length, 0);
    assert.equal(h.field('poolGenerator').props.value, identity(high));
    assert.deepEqual(h.requests, [{ action: 'draft', activeConfigId: 'work', revision: 4, targets: [low, high, plain], generator: high, language }]);
    assert.equal(reads(), 0); assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0);
  }
});

test('history refresh revalidates the host once, adopts silent changes and validates records against the new scope', async context => {
  const h = setup(context, pooled(), 'zh'), changed = pooled();
  changed.configs[2].pool.targets = [target('new-model')]; changed.configs[2].pool.experience = true;
  const reads = mirrorFor(h, () => { h.change({ revision: 5, value: { ui: changed }, user: { ui: copy(changed) }, writable: false }, false); });
  const data = history(); data.records[0] = { ...data.records[0], ...changed.configs[2].pool.targets[0] }; data.suggestions = [];
  h.invoke = request => request.revision === 4 ? refused() : ok(data);
  await h.click('poolHistory');
  assert.deepEqual(h.requests, [4, 5].map(revision => ({ action: 'summary', activeConfigId: 'work', revision })));
  assert.equal(reads(), 1); assert.equal(h.state().revision, 5); assert.ok(h.nodes().includes(h.t('poolExperienceOn')));
  assert.equal(h.all('data-pool-record').length, 1); assert.equal(h.button('record_clear').props.disabled, true);
  assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0);
});

test('manual refresh retries at most once; a layer mismatch never retries and diagnostics stay private', async context => {
  const h = setup(context); await h.click('poolHistory');
  const reads = mirrorFor(h, () => { h.replace(pooled()); });
  h.invoke = () => refused();
  await h.click('poolHistoryRefresh'); assert.equal(reads(), 1); assert.deepEqual(h.requests.map(r => r.revision), [4, 4, 5]);
  assert.ok(h.nodes().includes(h.t('POOL_STALE'))); assert.equal(h.all('data-pool-record').length, 0);
  h.invoke = () => refused('POOL_LAYER_MISMATCH'); await h.click('poolHistoryRefresh');
  assert.ok(h.nodes().includes(h.t('POOL_LAYER_MISMATCH'))); assert.equal(reads(), 1); assert.equal(h.requests.length, 4);
  assert.doesNotMatch(JSON.stringify(h.nodes()), /private diagnostic/);
});

test('a different active pool exits history with an alert instead of loading another pool', async context => {
  const h = setup(context); h.invoke = () => refused(); mirrorFor(h, () => { h.replace(twoPools()); });
  await h.click('poolHistory'); assert.equal(h.state().configSet.activeConfigId, 'pool-1');
  assert.equal(h.all('data-pool-home').length, 1); assert.equal(h.requests.length, 1);
  assert.ok(h.nodes().some(n => n?.props?.role === 'alert' && n.props.children.includes(h.t('poolSwitched'))));
  h.invoke = () => ok(history()); await h.click('poolHistory'); h.click('back');
  assert.ok(!h.nodes().includes(h.t('poolSwitched'))); assert.equal(h.writes.length, 0);
});

test('a host switch after history has loaded hides the old controls and announces the new scope', async context => {
  const h = setup(context); await h.click('poolHistory'); const old = h.button('record_clear');
  h.replace(twoPools()); old.props.onClick();
  assert.equal(h.all('data-pool-home').length, 1); assert.equal(h.all('data-pool-record').length, 0);
  assert.ok(h.nodes().includes(h.t('poolSwitched'))); assert.equal(h.requests.length, 1); assert.equal(h.writes.length, 0);
});

test('a retained or failed settings mirror cannot authorize a retry, even if the form remains ready', async context => {
  for (const failure of [old => old, old => ({ ...old, error: 'private diagnostic' }), () => { throw Error('private diagnostic'); }]) {
    const h = setup(context); h.invoke = () => refused(); mirrorFor(h, failure); await h.click('poolHistory');
    assert.equal(h.requests.length, 1); assert.ok(h.nodes().includes(h.t('poolRefreshFailed')));
    assert.doesNotMatch(JSON.stringify(h.nodes()), /private diagnostic/); assert.equal(h.writes.length, 0);
  }
});

test('leaving history during revalidation prevents a late retry or page resurrection', async context => {
  const h = setup(context), started = deferred(), gate = deferred(); h.invoke = () => refused();
  mirrorFor(h, async () => { started.resolve(); await gate.promise; h.replace(pooled()); });
  const reading = h.click('poolHistory'); await started.promise; h.click('back'); gate.resolve(); await reading;
  assert.equal(h.requests.length, 1); assert.equal(h.signals[0].aborted, true); assert.equal(h.all('data-pool-home').length, 1);
  assert.ok(!h.nodes().includes(h.t('poolRefreshFailed'))); assert.equal(h.writes.length, 0);
});

test('stale history mutations and AI generation revalidate but never replay, even in the same pool', async context => {
  for (const action of ['clear', 'remove', 'disable', 'correct', 'draft']) {
    const h = setup(context), reads = mirrorFor(h, () => { h.replace(pooled()); });
    h.invoke = request => request.action === 'summary' ? ok(history()) : refused();
    if (action === 'draft') {
      h.click('poolDraft'); h.fill('poolMethod', 'ai'); h.fill('poolGenerator', identity(high)); await h.click('poolGenerateAI');
      assert.ok(h.nodes().includes(h.t('poolDraftStale')));
    } else {
      await h.click('poolHistory');
      if (action === 'correct') { h.fill('poolCorrect', 'corrected'); await h.click('poolSaveCorrection'); }
      else { h.click('record_' + action); await h.click('recordConfirm_' + action); }
      assert.ok(h.nodes().includes(h.t('poolWriteStale'))); assert.equal(h.all('data-pool-record').length, 0);
    }
    assert.deepEqual(h.requests.map(r => r.action), action === 'draft' ? [action] : ['summary', action]);
    assert.equal(reads(), 1); assert.equal(h.state().revision, 5); assert.equal(h.writes.length, 0);
  }
});

test('a pool switch, reconnection or out-of-scope record cannot authorize stale record controls', async context => {
  const h = setup(context); h.invoke = () => ok({ ...history(), records: [{ ...history().records[0], model: 'not-in-pool' }] });
  await h.click('poolHistory'); assert.ok(h.nodes().includes(h.t('poolSummaryFailed'))); assert.ok(!h.button('record_clear'));
  h.invoke = () => ok(history()); await h.click('poolHistoryRefresh'); h.click('record_clear'); const stale = h.button('recordConfirm_clear');
  await h.editor.resetConnection(); await stale.props.onClick(); assert.equal(h.requests.length, 2);
  const gate = deferred(); h.invoke = () => gate.promise; const pending = h.click('poolHistory');
  h.replace(twoPools()); gate.resolve(ok(history())); await pending;
  assert.equal(h.all('data-pool-record').length, 0); assert.equal(h.all('data-pool-home').length, 1);
  assert.equal(h.state().configSet.activeConfigId, 'pool-1');
  assert.equal(h.requests.length, 3); assert.equal(h.writes.length, 0);
});

test('suggestions are settings-only, read-only and independent of experience collection; updates are explicit and never write configuration', async context => {
  const h = setup(context), data = history();
  data.records[0].projectRef = 'a1b2c3d4e5f6';
  data.records.push({ ...data.records[0], id: 'r2', outcome: 'environment', tags: [], usage: { inputTokens: 120, outputTokens: 45, partial: true } });
  h.invoke = request => {
    if (request.action === 'correct') Object.assign(data.records[0], { outcome: request.outcome, correctedByOwner: true });
    if (request.action === 'disable') data.records[0].disabled = true;
    if (request.action === 'remove') data.records.shift();
    if (request.action === 'clear') data.records = [];
    return ok(data);
  };
  assert.equal(h.all('data-pool-suggestions').length, 0); assert.equal(h.requests.length, 0);
  await h.click('poolHistory'); assert.deepEqual(h.requests, [{ action: 'summary', activeConfigId: 'work', revision: 4 }]);
  const suggestions = h.section('data-pool-suggestions', true);
  assert.ok(suggestions.includes(h.t('suggest_review'))); assert.ok(!suggestions.some(row => ['button', 'select', 'input'].includes(row?.type)));
  assert.ok(h.nodes().some(row => typeof row === 'string' && row.includes('0.05 USD')));
  assert.ok(h.section('data-pool-record', 'r1').some(row => typeof row === 'string' && row.includes('Project code: a1b2c3d4e5f6')));
  assert.ok(h.section('data-pool-record', 'r2').some(row => typeof row === 'string' && row.includes(h.t('poolUsagePartial')) && !row.includes('0.05 USD')));
  assert.equal(h.field('poolCorrect', h.section('data-pool-record', 'r2')), undefined);
  h.fill('poolCorrect', 'corrected'); assert.equal(h.requests.length, 1); await h.click('poolSaveCorrection');
  assert.deepEqual(h.requests.at(-1), { action: 'correct', activeConfigId: 'work', revision: 4, id: 'r1', outcome: 'corrected' });
  assert.ok(h.nodes().includes(h.t('poolCorrected')));
  h.click('record_disable'); await h.click('recordConfirm_disable'); assert.ok(h.nodes().includes(h.t('poolRecordDisabled')));
  assert.equal(h.field('poolCorrect'), undefined); h.click('record_remove'); await h.click('recordConfirm_remove');
  assert.equal(h.all('data-pool-record').length, 1);
  h.click('record_clear'); const stale = h.button('recordConfirm_clear'); h.click('cancelDeleteConfig'); await stale.props.onClick();
  assert.equal(h.requests.length, 4); h.click('record_clear'); await h.click('recordConfirm_clear');
  assert.ok(h.nodes().includes(h.t('poolNoRecords'))); assert.deepEqual(h.requests.map(row => row.action), ['summary', 'correct', 'disable', 'remove', 'clear']);
  assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0); h.click('back'); assert.equal(h.all('data-pool-suggestions').length, 0);
});

test('unavailable storage, unknown management receipts, late history and read-only hosts fail closed', async context => {
  const h = setup(context), gate = deferred(); h.invoke = () => gate.promise;
  const pending = h.click('poolHistory'); h.click('back'); gate.resolve(ok(history())); await pending; assert.equal(h.all('data-pool-record').length, 0);
  h.invoke = () => ok({ ...history(), records: [], experienceUnavailable: true }); await h.click('poolHistory');
  assert.ok(h.nodes().includes(h.t('poolSummaryFailed'))); assert.ok(!h.nodes().includes(h.t('poolNoRecords')));
  assert.equal(h.all('data-pool-suggestions').length, 1);
  h.invoke = () => ok(history()); await h.click('poolHistoryRefresh'); h.click('record_clear');
  h.invoke = () => { throw Error('private'); }; await h.click('recordConfirm_clear');
  assert.ok(h.nodes().includes(h.t('poolRecordUnconfirmed'))); assert.ok(!h.button('record_clear'));
  h.invoke = () => ok(history()); await h.click('poolHistoryRefresh');
  h.click('record_clear'); const old = h.button('recordConfirm_clear'); h.change({ writable: false }); await old.props.onClick();
  assert.equal(h.requests.length, 5); assert.equal(h.button('recordConfirm_clear').props.disabled, true); assert.equal(h.writes.length, 0);
});

test('settings descriptors match host wire bindings and reject malformed draft and history data', () => {
  const descriptors = plugin.catalogRemoteDescriptors(); assert.deepEqual(copy(descriptors), copy(catalogDescriptors()));
  const pool = descriptors[1], parse = pool.result.create().parse, request = pool.parameters[0].codec.create().parse;
  const base = { action: 'summary', revision: 2, activeConfigId: 'work' };
  assert.deepEqual(request(base), base);
  for (const patch of [{ revision: -1 }, { activeConfigId: '../invalid' }, { apiKey: 'x' }, { action: 'draft', targets: [high, high] },
    { action: 'correct', id: 'r1', outcome: 'unknown' }, { action: 'draft', targets: [low], generator: { ...high, note: 'x' } }]) {
    assert.throws(() => request({ ...base, ...patch }));
  }
  for (const value of [{ drafts: [proposal(), proposal()] }, { drafts: [{ ...proposal(), generated: '' }] }, { records: [] },
    { ...history(), records: [{ ...history().records[0], projectRef: 'D:/private' }] },
    { ...history(), records: [{ ...history().records[0], disabled: 'no' }] }, { records: [], suggestions: [{ ...high, kind: 'rewrite' }] }]) {
    assert.throws(() => parse(value));
  }
  const value = history(); value.records[0].raw = 'not-for-ui'; assert.doesNotMatch(JSON.stringify(parse(value)), /not-for-ui/);
});

// Same expansion as flatten(), but every node keeps its rendered ancestors so container
// rules can be checked against the element that actually holds the node.
function chain(node, parents = []) {
  if (node === null || node === undefined || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(item => chain(item, parents));
  if (typeof node !== 'object') return [];
  if (typeof node.type === 'function') return chain(node.type(node.props), parents);
  return [{ node, parents }, ...chain(node.props?.children, [...parents, node])];
}

test('both languages expose responsive native controls and honest capability boundaries', context => {
  for (const language of ['zh', 'en']) {
    const h = setup(context, pooled(), language), dictionary = plugin.dictionaries[language];
    const roots = [];
    const render = () => { const tree = h.render(); roots.push(tree); return flatten(tree); };
    const nodes = render();
    for (const key of ['title', 'authority', 'executionEvidence']) assert.ok(nodes.includes(dictionary[key]), key);
    for (const name of ['poolName', 'poolModels', 'capabilities', 'chooseModel', 'effort']) assert.ok(nodes.includes(dictionary[name]), name);
    assert.equal(nodes.some(node => node?.type === 'details'), false);
    for (const key of ['roles', 'modelUsage', 'defaultModel', 'poolUseClassic', 'migrationPending']) assert.ok(!Object.hasOwn(dictionary, key), key);
    h.ui.go('capabilities');
    const editor = render();
    for (const name of ['description', 'descriptionHelp', 'chooseModel']) assert.ok(editor.includes(dictionary[name]), name);
    h.ui.go('advanced');
    const advanced = render();
    assert.ok(advanced.some(node => node?.props?.['data-router-view'] === 'advanced'));
    assert.ok(advanced.includes(dictionary.advanced)); assert.ok(advanced.includes(dictionary.authority)); assert.ok(advanced.includes(dictionary.limits));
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
    assert.equal(h.writes.length, 0);
  }
});

test('unsupported documents are read-only even when masked by a valid pool or hidden in an inactive row', async context => {
  const bad = [null, {}, ...[0, 6, 7, 9].map(schemaVersion => ({ ...twoPools(), schemaVersion }))];
  for (const mutate of [ui => { delete ui.configs[1].pool; }, ui => { delete ui.configs[1].pool.preference; },
    ui => { ui.configs[1].roles = []; }, ui => { ui.configs[1].defaultModel = low; }, ui => { ui.configs[1].manualModels = []; },
    ui => { ui.configs[1].pool.targets[0].effort = 'default'; }, ui => { ui.limits = { unknown: 2 }; },
    ui => ui.capabilities.push(ui.capabilities[0]), ui => { ui.capabilities[0].description = 'x'.repeat(1001); },
    ui => { ui.capabilities[0].sources = [{ secret: 'DO-NOT-PRINT' }]; }]) {
    const ui = twoPools(); mutate(ui); bad.push(ui);
  }
  const valid = { ui: twoPools() };
  for (const invalid of [{ policy: {} }, { ...valid, policy: {} }, ...bad.map(ui => ({ ui }))]) {
    for (const [user, value] of [[invalid, invalid], [invalid, valid], [valid, invalid]]) {
      const h = setup(context, twoPools()); h.change({ user, value });
      const nodes = h.nodes(); assert.equal(h.state().invalidSource, true);
      assert.ok(nodes.some(text => typeof text === 'string' && text.includes(h.t('invalidSource'))));
      if (Number.isInteger(invalid.ui?.schemaVersion)) assert.ok(nodes.some(text => typeof text === 'string' && text.includes('ui.schemaVersion: ' + invalid.ui.schemaVersion)));
      assert.equal(nodes.some(node => ['input', 'select', 'textarea', 'pre'].includes(node?.type)), false);
      assert.equal(h.field('enabled').props.disabled, true); assert.equal(h.button('poolAdd'), undefined);
      assert.equal(h.button('advancedLink'), undefined); assert.ok(!nodes.includes(h.t('sessionToolHint')));
      const rendered = nodes.map(node => typeof node === 'object' ? { ...node.props, children: undefined } : node);
      assert.doesNotMatch(JSON.stringify([rendered, h.state()]), /DO-NOT-PRINT/);
      assert.equal(h.editor.edit(next => { next.enabled = true; }), false);
      assert.equal(await h.editor.save(), false); assert.equal(await h.editor.renameConfig('Never'), false);
      assert.equal(h.writes.length, 0); assert.deepEqual(h.saved(), user.ui);
    }
  }
});

test('cross-realm validation rejects non-data properties without calling getters or coercing invalid efforts to null', context => {
  let calls = 0;
  for (const mutate of [row => { row.extra = undefined; }, row => { row.effort = NaN; },
    row => Object.defineProperty(row, 'model', { get() { calls++; return 'm1'; } }), row => Object.defineProperty(row, 'hidden', { value: 2 }),
    row => { row[Symbol('hidden')] = 1; }, row => { row.toJSON = () => { calls++; return low; }; }]) {
    const ui = twoPools(), h = setup(context); mutate(ui.configs[1].pool.targets[0]);
    h.change({ user: { ui } }); assert.equal(h.state().invalidSource, true); assert.equal(h.editor.canManageConfigs(), false);
  }
  assert.equal(calls, 0);
});

test('a valid but different overlay cannot silently overwrite an inactive pool', async context => {
  const h = setup(context, twoPools()), overlay = twoPools();
  overlay.configs[1].name = 'Changed by another layer'; h.change({ value: { ui: overlay } });
  assert.equal(h.state().invalidSource, true); assert.ok(h.nodes().includes(h.t('layerMismatch')));
  assert.equal(await h.editor.switchConfig('pool-2'), false); assert.equal(h.writes.length, 0);
  const replacement = twoPools(); h.replace(replacement); await h.editor.reload(); assert.equal(h.state().invalidSource, false);
  h.click('capabilities'); change(h.area(), 'New note'); await h.flush();
  assert.equal(h.writes.length, 1); assert.deepEqual(h.saved().configs, replacement.configs);
  assert.deepEqual(h.saved().capabilities, [{ ...replacement.capabilities[0], description: 'New note' }]);
});

test('invalid hidden or effective updates fence edits and IME; newer host revisions discard the old draft', async context => {
  for (const hidden of [false, true]) for (const bumped of [false, true]) {
    const h = setup(context); h.click('capabilities'); const old = h.area(); change(old, 'retain dirty draft');
    const draft = copy(h.state().draft), broken = { ui: { schemaVersion: 0 } };
    h.change({ revision: bumped ? 5 : 4, user: broken, value: hidden ? { ui: pooled() } : broken });
    assert.equal(h.state().invalidSource, true);
    if (bumped) {
      assert.equal(h.state().dirty, false); assert.equal(h.state().error, h.t('conflict'));
      assert.doesNotMatch(JSON.stringify(h.state()), /retain dirty draft/);
    } else { assert.equal(h.state().dirty, true); assert.deepEqual(copy(h.state().draft), draft); }
    const before = copy(h.state().draft); old.props.onCompositionStart(); change(old, 'stale');
    assert.equal(h.editor.composing, false); assert.deepEqual(copy(h.state().draft), before);
    assert.equal(await h.editor.save(), false); await h.editor.resetConnection(); await h.editor.reload();
    assert.equal(h.state().invalidSource, true); assert.equal(h.writes.length, 0);
  }
});

test('receipt normalization fills only schema defaults and never repairs invalid or unsupported documents', () => {
  const base = singlePool({ targets: [low] }, ' First ');
  assert.deepEqual(copy(plugin.normalizeAckUi(base)), { ...base, delegationTendency: 'autonomous', limits: copy(plugin.emptyDraft().limits), capabilities: [],
    configs: [{ ...base.configs[0], name: 'First', pool: { preference: 'balanced', experience: false, retentionDays: 90, targets: [{ ...low, enabled: true }] } }] });
  for (const value of [null, {}, { ...base, schemaVersion: 7 }, { ...base, delegationTendency: 'quality' }, { ...base, extra: [] }, { ...base, capabilities: [{ model: 'm1', provider: 'p' }] }]) {
    assert.deepEqual(copy(plugin.normalizeAckUi(value)), value);
  }
});

test('noncanonical native IDs never enter pool or shared capability pickers', context => {
  const h = setup(context), response = copy(catalog);
  const bad = [' padded', 'padded ', 'x'.repeat(201), 'tab\there'];
  const group = response.groups[0];
  for (const id of bad) {
    response.groups.push({ id, models: [{ id: 'bad-provider' }] });
    group.models.push({ id }); group.models[0].reasoning.efforts.push({ id });
  }
  group.models.push({ id: 'only-invalid', reasoning: { efforts: bad.map(id => ({ id })) } });
  h.catalog.publish({ status: 'ready', ...plugin.normalizeCatalog(response) });
  const options = name => flatten(h.field(name)).filter(item => item?.type === 'option').map(item => item.props.value);
  const rejected = [...bad.flatMap(id => [{ provider: id, model: 'bad-provider' }, { provider: 'p', model: id }]), { provider: 'p', model: 'only-invalid' }];
  for (const row of rejected) {
    assert.equal(options('chooseModel').includes(plugin.modelKey(row)), false); h.choose(row);
  }
  assert.equal(h.field('chooseModel').props.value, ''); h.choose(low);
  for (const id of bad) { assert.equal(options('effort').includes(plugin.effortKey(id)), false); h.fill('effort', plugin.effortKey(id)); }
  assert.equal(h.button('poolAdd').props.disabled, true); assert.equal(h.state().dirty, false);
  h.click('capabilities'); const offered = options('chooseModel');
  for (const row of rejected) assert.equal(offered.includes(plugin.modelKey(row)), false);
  assert.ok(offered.includes(plugin.modelKey(plain))); assert.equal(h.writes.length, 0);
});

test('undoing new shared notes cancels autosave and leaves all pools unchanged', async context => {
  const initial = twoPools(), h = setup(context, initial), baseline = copy(h.state().draft); h.click('capabilities');
  for (const row of [other, plain]) {
    h.choose(row); change(h.area(), 'Not final'); assert.equal(h.timers.size, 1); assert.equal(h.state().dirty, true);
    change(h.area(), ''); assert.equal(h.timers.size, 0); assert.equal(h.state().dirty, false);
    assert.deepEqual(copy(h.state().draft), baseline);
  }
  assert.equal(await h.editor.save(), false); assert.deepEqual(h.saved(), initial); assert.equal(h.writes.length, 0);
});

test('a full shared library prevents additions but still permits editing an existing model note', async context => {
  const ui = twoPools();
  while (ui.capabilities.length < 4096) ui.capabilities.push({ provider: 'past', model: 'm' + ui.capabilities.length, description: '' });
  const h = setup(context, ui); h.click('capabilities'); h.choose(other); const blocked = h.area();
  assert.equal(blocked.props.disabled, true); assert.ok(h.nodes().includes(h.t('capabilityLimit')));
  change(blocked, 'overflow'); assert.equal(h.state().dirty, false); assert.equal(h.timers.size, 0);
  h.choose(low); assert.equal(h.area().props.disabled, false); change(h.area(), 'Merged text'); await h.flush();
  const saved = h.saved().capabilities;
  assert.equal(saved.length, 4096); assert.deepEqual(saved[0], { ...ui.capabilities[0], description: 'Merged text' });
  assert.deepEqual(saved.slice(1), ui.capabilities.slice(1));
});

test('shared notes key by provider and model, respect IME and reach inactive pools across efforts', async context => {
  const initial = twoPools(), h = setup(context, initial), response = copy(catalog);
  const second = { provider: 'another', model: 'worker' };
  response.groups.push({ id: second.provider, models: [{ id: second.model }] });
  h.catalog.publish({ status: 'ready', ...plugin.normalizeCatalog(response) }); h.click('capabilities');
  const options = flatten(h.field('chooseModel')).filter(node => node?.type === 'option').map(node => node.props.value);
  assert.deepEqual(options, [low, plain, other, second].map(plugin.modelKey));
  assert.ok(h.nodes().some(text => typeof text === 'string' && text.includes('First · Second'))); assert.equal(h.area().props.maxLength, 1000);
  const old = h.area(); old.props.onCompositionStart(); change(old, '适合审阅');
  assert.equal(await h.editor.save(), false); assert.equal(h.writes.length, 0); old.props.onCompositionEnd(); await h.flush();
  assert.deepEqual(h.saved().configs, initial.configs);
  assert.deepEqual(h.saved().capabilities, [{ ...initial.capabilities[0], description: '适合审阅' }]);
  h.choose(second); assert.equal(h.area().props.value, ''); assert.ok(h.nodes().includes(h.t('unused')));
  change(old, 'stale text'); assert.equal(h.state().dirty, false);
  for (const value of [' trailing ', 'unsafe\nline', 'x'.repeat(1001)]) {
    change(h.area(), value); assert.equal(h.area().props['aria-invalid'], true);
    assert.ok(h.nodes().includes(h.t('descriptionInvalid'))); assert.equal(await h.editor.save(), false);
  }
  change(h.area(), 'x'.repeat(1000)); await h.flush();
  assert.deepEqual(h.saved().capabilities[1], { ...second, description: 'x'.repeat(1000) });
  assert.equal(await h.editor.switchConfig('pool-2'), true); h.click('back');
  assert.ok(h.nodes().includes('适合审阅')); assert.deepEqual(h.saved().configs, initial.configs);
});

test('an invalid shared note stays discoverable after selecting another model or leaving the page', async context => {
  const h = setup(context); h.click('capabilities'); h.choose(other);
  change(h.area(), 'not finished '); h.choose(low);
  assert.equal(h.area().props.value, 'Handwritten'); assert.equal(await h.editor.save(), false);
  const warning = flatten(h.all('data-invalid-notes')[0]); assert.ok(warning.includes(h.t('fixNote')));
  warning.find(node => node?.type === 'button' && node.props.children.includes('p / other')).props.onClick();
  assert.equal(h.area().props.value, 'not finished '); assert.equal(h.area().props['aria-invalid'], true);
  h.click('back'); assert.ok(h.nodes().includes('p / other · ' + h.t('descriptionInvalid')));
  h.click('capabilities'); assert.equal(h.area().props.value, 'not finished ');
  change(h.area(), 'finished'); assert.equal(h.all('data-invalid-notes').length, 0);
  await h.flush(); assert.equal(h.writes.length, 1);
});

test('pool deletion disarms on host revisions, reused IDs, active edits, reconnect and cancellation', async context => {
  for (const scenario of ['revision', 'target', 'active', 'reset', 'cancel']) {
    const h = setup(context, twoPools()); h.click('managePresetOps');
    assert.equal(h.button('switchConfig').props['aria-label'], h.t('switchConfig') + ' Second');
    h.click('deleteConfig');
    const old = h.button('confirmDeleteConfig'); assert.equal(old.props.disabled, false);
    if (scenario === 'reset') await h.editor.resetConnection();
    else if (scenario === 'cancel') h.click('cancelDeleteConfig');
    else {
      const ui = twoPools();
      if (scenario === 'target') ui.configs[1].name = 'Different pool, same id';
      if (scenario === 'active') ui.configs[0].pool.preference = 'quality';
      h.change({ revision: scenario === 'revision' ? 5 : 4, user: { ui }, value: { ui } });
    }
    assert.equal(h.button('confirmDeleteConfig'), undefined, 'must disarm on re-render: ' + scenario);
    const before = copy(h.saved()); await old.props.onClick(); assert.equal(h.writes.length, 0); assert.deepEqual(h.saved(), before);
    h.click('deleteConfig'); await h.click('confirmDeleteConfig');
    assert.equal(h.writes.length, 1); assert.deepEqual(h.writes[0].configs, [before.configs[0]]);
  }
});

test('a pending save keeps text focusable but fences edits and actions until a verified receipt', async context => {
  const h = setup(context), gate = deferred(), accept = h.mutate;
  h.mutate = async value => { await gate.promise; return accept(value); };
  h.fill('poolInstruction', 'Editing'); const pending = h.flush();
  assert.equal(h.state().saving, true); assert.equal(h.state().receiptUnverified, true);
  for (const key of ['poolInstruction', 'poolDays']) {
    assert.equal(h.field(key).props.readOnly, true); assert.equal(h.field(key).props.disabled, false);
  }
  for (const key of ['chooseModel', 'effort', 'poolPreference']) assert.equal(h.field(key).props.disabled, true);
  assert.equal(h.button('poolDraft').props.disabled, true);
  h.fill('poolInstruction', 'Must not apply'); assert.equal(h.state().draft.pool.instruction, 'Editing');
  gate.resolve(); await pending; assert.equal(h.writes.length, 1); assert.equal(h.saved().configs[2].pool.instruction, 'Editing');
  assert.equal(h.field('poolInstruction').props.readOnly, false);
  h.mutate = () => ok({}); h.fill('poolInstruction', 'Unverified'); await h.flush();
  assert.equal(h.state().receiptUnverified, true); assert.equal(h.field('poolInstruction').props.disabled, true);
});

test('an altered inactive pool never acknowledges the requested write, raw or effective', async context => {
  for (const raw of [false, true]) {
    const h = setup(context);
    h.mutate = request => {
      const actual = copy(request); actual.configs[1].pool.targets[0].effort = null;
      h.change({ revision: 5, user: { ui: raw ? actual : request }, value: { ui: actual } }); return ok({});
    };
    h.fill('poolInstruction', 'Pending'); await h.flush();
    assert.equal(h.state().saved, false); assert.equal(h.state().receiptUnverified, raw); assert.equal(h.state().savedButNotLive, !raw);
    assert.equal(await h.editor.switchConfig('pool-2'), false); assert.equal(await h.editor.save(), false);
    assert.equal(h.writes.length, 1); assert.equal(h.timers.size, 0);
  }
});
