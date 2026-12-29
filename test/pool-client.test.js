import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { normalizeConfigSets, toDirectConfig } from '../src/config.js';
import { catalogDescriptors } from '../src/catalog-remote.js';
import { target, role } from './direct-fixture.js';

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
const identity = row => JSON.stringify([row.provider, row.model, row.effort]);
const catalog = { groups: [{ id: 'p', name: 'Provider', models: [
  { id: 'worker', contextWindow: 4096, inputModalities: ['text'], token: 'not-for-ui', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } },
  { id: 'plain' }, { id: 'other', reasoning: { efforts: [{ id: 'exact' }] } }
] }], failures: [], health: { service: 'mounted', enabled: true, configuration: 'valid', nativeDefault: null,
  allowedRoutes: [{ provider: 'p', model: 'worker' }], authorization: 'allowlist' } };
const classic = () => ({ schemaVersion: 7, activeConfigId: 'a', enabled: true, configs: [
  { id: 'a', name: 'First', defaultModel: low, roles: [role('Build', high)], manualModels: [high, plain] },
  { id: 'b', name: 'Second', defaultModel: other, manualModels: [low] }
], capabilities: [{ provider: 'p', model: 'worker', description: 'Handwritten' }] });
const pooled = () => ({ ...classic(), schemaVersion: 8, activeConfigId: 'work', configs: [...classic().configs,
  { id: 'work', name: 'Pool', pool: { preference: 'balanced', targets: [low, high, plain, { ...other, enabled: false }] } }],
  capabilities: [{ ...classic().capabilities[0], sources: [{ presetId: 'a', presetName: 'First', id: 'old', name: 'Old', effort: 'high', description: 'Original' }] }] });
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
  h.nodes = () => flatten(plugin.RouterSettings({ editor: h.editor, ui: h.ui, catalog: h.catalog, t }));
  h.all = attr => h.nodes().filter(node => node?.props?.[attr] !== undefined);
  h.section = (attr, value) => flatten(h.nodes().find(node => node?.props?.[attr] === value));
  h.field = (key, nodes = h.nodes()) => nodes.find(node => node?.props?.['aria-label'] === t(key));
  h.button = (key, nodes = h.nodes()) => nodes.find(node => node?.type === 'button' && node.props.children.includes(t(key)));
  h.click = (key, nodes) => {
    const button = h.button(key, nodes); assert.ok(button, key); assert.ok(!button.props.disabled, key); return button.props.onClick();
  };
  h.fill = (key, value) => h.field(key).props.onChange({ target: { value } });
  h.option = label => h.nodes().find(node => node?.props?.type === 'checkbox' && node.props['aria-label'] === label);
  h.row = row => h.section('data-pool-target', identity(row));
  context.after(() => { h.ui.cancelPoolRequest(); h.editor.dispose(); h.catalog.dispose(); });
  return h;
}

test('a fresh profile leads with a smart pool, keeps the classic entry and never fabricates a saved preset', async context => {
  const h = setup(context, null, 'zh');
  assert.equal(h.button('poolCreate').props.children.at(-1), '创建智能模型池');
  assert.equal(h.all('data-classic-editor')[0].props.hidden, true);
  h.click('poolUseClassic'); assert.equal(h.all('data-classic-editor')[0].props.hidden, false);
  h.click('poolCreate'); assert.equal(h.all('data-pool-preview-target').length, 0);
  h.fill('chooseModel', plugin.modelKey(low)); assert.equal(h.button('poolAdd').props.disabled, true);
  h.fill('effort', plugin.effortKey('high')); h.click('poolAdd');
  assert.equal(h.all('data-pool-preview-target').length, 1); assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0);
  await h.click('poolConfirmCreate');
  assert.equal(h.writes.length, 1); assert.equal(h.saved().enabled, false); assert.equal(h.saved().configs.length, 1);
  assert.deepEqual(h.saved().configs[0].pool.targets, [high]); assert.equal(h.all('data-pool-home').length, 1);
  for (const key of ['roles', 'levels', 'defaultModel', 'defaultHelp']) assert.ok(!h.nodes().includes(h.t(key)));
  assert.equal(h.all('data-default-model').length, 0); assert.equal(h.requests.length, 0);
});

test('copy preview defaults to current only; additions, omissions and disabled manual entries require explicit confirmation', async context => {
  const initial = classic(), h = setup(context, initial);
  h.click('poolCreate'); assert.equal(h.option('First').props.checked, true); assert.equal(h.option('Second').props.checked, false);
  assert.equal(h.all('data-pool-preview-target').length, 3); assert.ok(h.nodes().includes(h.t('poolExcluded')));
  const stale = h.button('poolConfirmCreate'); h.option('Second').props.onChange();
  assert.equal(h.all('data-pool-preview-target').length, 4); assert.ok(h.nodes().includes(h.t('poolNewTarget')));
  await stale.props.onClick(); h.click('back'); assert.equal(h.writes.length, 0); assert.equal(h.timers.size, 0);
  h.click('poolCreate'); h.option('First').props.onChange(); assert.equal(h.button('poolConfirmCreate').props.disabled, true);
  assert.ok(h.nodes().some(row => typeof row === 'string' && row.includes(h.t('poolOmitted'))));
  h.option('First').props.onChange(); h.option('Second').props.onChange();
  h.fill('poolNewName', 'SECOND'); assert.equal(h.button('poolConfirmCreate').props.disabled, true);
  h.fill('poolNewName', 'My pool'); await h.click('poolConfirmCreate');
  assert.equal(h.saved().schemaVersion, 8); assert.equal(h.saved().enabled, true); assert.equal(h.writes.length, 1);
  assert.deepEqual(h.saved().configs.slice(0, 2), initial.configs); assert.deepEqual(h.saved().capabilities, initial.capabilities);
  const added = h.saved().configs[2]; assert.equal(h.saved().activeConfigId, added.id);
  assert.deepEqual(Object.keys(added).sort(), ['id', 'name', 'pool']);
  assert.deepEqual(added.pool.targets, [low, high, plain, other].map(row => ({ ...row, enabled: row !== plain })));
  assert.equal(await h.editor.switchConfig('a'), true); assert.equal(h.all('data-pool-home').length, 0);
  assert.ok(h.nodes().includes(h.t('roles'))); assert.equal(await h.editor.switchConfig(added.id), true);
  assert.deepEqual(h.saved().configs.slice(0, 2), initial.configs);
});

test('v6 original notes survive pool creation; only the matching host receipt may activate it', async context => {
  const initial = { schemaVersion: 6, enabled: true, activeConfigId: 'a', configs: [{ id: 'a', name: 'Old', defaultCandidateId: 'a', candidates: [
    { id: 'a', name: 'A', ...low, description: 'Original A' }, { id: 'b', name: 'B', ...high, description: 'Original B' }
  ] }] };
  const h = setup(context, initial), gate = deferred(), converted = toDirectConfig(initial);
  h.click('poolCreate'); const old = h.button('poolConfirmCreate');
  h.mutate = () => gate.promise;
  const pending = old.props.onClick(); await old.props.onClick(); assert.equal(h.writes.length, 1);
  assert.equal(h.state().configSet.activeConfigId, 'a'); assert.equal(h.all('data-pool-home').length, 0);
  gate.resolve(ok({})); await pending; assert.equal(h.state().receiptUnverified, true);
  assert.equal(h.button('poolConfirmCreate').props.disabled, true); assert.deepEqual(h.saved(), initial);
  h.replace(h.writes[0]); assert.equal(h.all('data-pool-home').length, 1);
  assert.deepEqual(h.saved().configs[0], converted.configs[0]); assert.deepEqual(h.saved().capabilities, converted.capabilities);
  assert.equal(h.saved().configs[1].pool.targets[1].enabled, false);
});

test('the owner can narrow a merge by exact effort before activation, and changing sources resets those choices', async context => {
  const initial = classic(), h = setup(context, initial); h.click('poolCreate');
  const option = row => h.section('data-pool-preview-target', identity(row)).find(node => node?.props?.type === 'checkbox');
  assert.equal(option(plain).props.checked, false); option(plain).props.onChange(); assert.equal(option(plain).props.checked, true);
  h.option('Second').props.onChange(); assert.equal(option(plain).props.checked, false);
  option(high).props.onChange(); assert.equal(option(low).props.checked, true); assert.equal(option(high).props.checked, false);
  assert.equal(h.timers.size, 0); assert.equal(h.writes.length, 0); await h.click('poolConfirmCreate');
  assert.deepEqual(h.saved().configs[2].pool.targets.filter(row => row.enabled).map(identity), [identity(low), identity(other)]);
  assert.deepEqual(h.saved().configs.slice(0, 2), initial.configs);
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
  assert.equal(h.all('data-archived-sources').length, 1); h.click('poolRemoveGenerated'); await h.flush();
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

test('new catalog targets must remain verifiable at confirmation; existing preset targets survive a missing catalog', async context => {
  const h = setup(context, classic()); h.click('poolCreate'); h.fill('chooseModel', plugin.modelKey(other));
  h.fill('effort', plugin.effortKey('exact')); h.click('poolAdd'); const confirm = h.button('poolConfirmCreate');
  h.catalog.publish({ status: 'error', groups: [], failures: [] }); await confirm.props.onClick();
  assert.equal(h.writes.length, 0); assert.equal(h.button('poolConfirmCreate').props.disabled, true);
  assert.ok(h.nodes().includes(h.t('poolCatalogChanged'))); h.click('poolRemove'); await h.click('poolConfirmCreate');
  assert.deepEqual(h.saved().configs.slice(0, 2), classic().configs);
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

test('a pool switch, reconnection or out-of-scope record cannot authorize stale record controls', async context => {
  const h = setup(context); h.invoke = () => ok({ ...history(), records: [{ ...history().records[0], model: 'not-in-pool' }] });
  await h.click('poolHistory'); assert.ok(h.nodes().includes(h.t('poolSummaryFailed'))); assert.ok(!h.button('record_clear'));
  h.invoke = () => ok(history()); await h.click('poolHistoryRefresh'); h.click('record_clear'); const stale = h.button('recordConfirm_clear');
  await h.editor.resetConnection(); await stale.props.onClick(); assert.equal(h.requests.length, 2);
  const gate = deferred(); h.invoke = () => gate.promise; const pending = h.click('poolHistory');
  h.replace(classic()); gate.resolve(ok(history())); await pending;
  assert.equal(h.all('data-pool-record').length, 0); assert.equal(h.all('data-default-model').length, 1);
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
