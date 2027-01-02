import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { compilePluginConfig, normalizePolicy, configuredTargets } from '../src/config.js';
import { LiveRouter } from '../src/live-router.js';
import { MemoryJournal } from './memory-journal.js';
import { singlePool, target } from './pool-fixture.js';

// Shell Node cannot read Electron's app.asar. This structural mock only loads the
// module; compiler tests below exercise the real implementation, not a mock.
const mockSource = 'function node(type, fields = {}) { const value = { type, meta: {}, ...fields }; for (const name of ["default", "description", "required", "step", "min", "max", "volatile"]) value[name] = function(arg = true) { const meta = { ...this.meta, [name]: arg }; if (name === "default" && arguments.length === 1) meta[name] = arguments[0]; return { ...this, meta }; }; return value; } export default { object: dict => node("object", { dict }), array: inner => node("array", { inner }), union: values => node("union", { list: values.map(value => typeof value === "object" ? value : node("const", { value })) }), string: () => node("string"), number: () => node("number"), boolean: () => node("boolean"), any: () => node("any") };';
const mockUrl = 'data:text/javascript,' + encodeURIComponent(mockSource);
const hook = registerHooks({ resolve(specifier, context, next) { return specifier === '@deepseek-ai/schemastery' ? { url: mockUrl, shortCircuit: true } : next(specifier, context); } });
let RouterConfig;
try { ({ RouterConfig } = await import('../src/ui-config.js')); } finally { hook.deregister(); }

const ui = (extra = {}) => singlePool({ enabled: true, targets: [target('m', 'low'), target('m', 'high')], ...extra });
const invalid = raw => assert.throws(() => compilePluginConfig(raw), { code: 'INVALID_CONFIG' });
function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }

test('native schema exposes only the ui entry and auditFile; ui stays volatile raw data', () => {
  assert.equal(RouterConfig.type, 'object');
  assert.deepEqual(Object.keys(RouterConfig.dict), ['ui', 'auditFile']);
  assert.equal(RouterConfig.dict.ui.type, 'any');
  assert.equal(RouterConfig.dict.ui.meta.volatile, true);
  assert.equal(RouterConfig.dict.ui.meta.default, undefined);
  assert.deepEqual(Object.keys(RouterConfig.dict.ui.meta).sort(), ['default', 'description', 'volatile']);
  assert.equal(RouterConfig.dict.auditFile.type, 'string');
  assert.equal(RouterConfig.dict.auditFile.meta.volatile, undefined);
});

test('schema describes only v8 model pools, exact targets and shared settings', () => {
  const description = RouterConfig.dict.ui.meta.description;
  assert.match(description, /仅支持模型池.*schemaVersion 8.*provider.*model.*effort/);
  assert.match(description, /模型能力说明、开关、单模型并发上限和元数据超时由所有池共享/);
  assert.match(description, /delegation_config/);
  assert.doesNotMatch(description, /schemaVersion [3-7]|defaultModel|生成草稿|草稿池|policy|别名/);
});

test('the absent entry initializes a fresh empty configuration; explicit incomplete values reject', () => {
  for (const raw of [undefined, {}, { ui: undefined }, { ui: undefined, auditFile: undefined }]) {
    const result = compilePluginConfig(raw);
    assert.deepEqual(result.policy, normalizePolicy());
    assert.equal(result.policy.enabled, false);
    assert.deepEqual(configuredTargets(result.policy), []); assert.equal(Object.hasOwn(result.policy, 'defaultModel'), false);
    assert.ok(Object.isFrozen(result));
  }
  invalid({ ui: {} });
  invalid({ ui: { enabled: false } });
  invalid({ ui: { schemaVersion: 0 } });
});

test('v8 pool compiles both exact efforts without introducing an implicit selection', () => {
  const raw = ui({ limits: { maxActivePerModel: 1 } });
  const result = compilePluginConfig({ ui: raw });
  assert.deepEqual(result.policy, normalizePolicy({ enabled: true, pool: raw.configs[0].pool, capabilities: [], limits: raw.limits }));
  assert.deepEqual(configuredTargets(result.policy), [target('m', 'low'), target('m', 'high')]);
  assert.deepEqual(Object.keys(result.policy).sort(), ['capabilities', 'enabled', 'limits', 'pool']);
  assert.deepEqual(Object.keys(result), ['policy', 'activeConfigId']);
  assert.equal(result.activeConfigId, raw.activeConfigId);
});

test('unknown entry and configuration fields reject', () => {
  for (const raw of [{ extra: ui() }, { extra: undefined }, { extra: null }, { ui: ui(), extra: undefined }]) invalid(raw);
  for (const value of [{ schemaVersion: 0 }, { ...ui(), extra: true }, { ...ui(), limits: { unknown: 1 } }]) invalid({ ui: value });
  for (const schemaVersion of [6, 7]) invalid({ ui: { ...ui(), schemaVersion } });
  for (const fields of [{ candidates: [] }, { defaultModel: target('m') }, { roles: [] }, { sources: [] }]) {
    const raw = ui(); Object.assign(raw.configs[0], fields); invalid({ ui: raw });
  }
});

test('audit path remains an independent optional field', () => {
  assert.equal(compilePluginConfig({ ui: ui(), auditFile: '' }).auditFile, undefined);
  assert.equal(compilePluginConfig({ ui: ui(), auditFile: 'C:/audit.jsonl' }).auditFile, 'C:/audit.jsonl');
  assert.equal(compilePluginConfig({ auditFile: 'C:/audit.jsonl' }).auditFile, 'C:/audit.jsonl');
  invalid({ ui: ui(), auditFile: 2 });
});

test('precise effort including null is retained; malformed or duplicate targets and unknown fields reject', () => {
  assert.equal(compilePluginConfig({ ui: ui({ targets: [target('m')] }) }).policy.pool.targets[0].effort, null);
  for (const targets of [
    [{ provider: 'p', model: 'm' }], [{ ...target('m'), effort: undefined }], [target('m', '')], [target('m', 'default')],
    [{ ...target('m'), provider: undefined }], [{ ...target('m'), model: '' }], [{ ...target('m'), note: 'multi\nline' }],
    [{ ...target('m'), unknown: true }], [target('m'), target('m')],
  ]) invalid({ ui: ui({ targets }) });
  for (const extra of [{ unknown: true }, { preference: undefined }, { sources: [] }]) {
    const raw = ui(); Object.assign(raw.configs[0].pool, extra); invalid({ ui: raw });
  }
  for (const raw of [null, [], { ui: null }, { ui: [] }, { ui: 'text' }, { auditFile: 2 }, { unknown: true }, { ui: { schemaVersion: 9 } }]) invalid(raw);
});

test('descriptor-first copying rejects getters, functions, pollution and hidden or symbol data', () => {
  let evaluated = false; const raw = {};
  Object.defineProperty(raw, 'ui', { enumerable: true, get() { evaluated = true; return ui(); } }); invalid(raw);
  const nested = ui();
  Object.defineProperty(nested.configs[0].pool.targets[0], 'effort', { enumerable: true, get() { evaluated = true; return 'low'; } });
  invalid({ ui: nested });
  const extra = ui(); Object.defineProperty(extra, 'models', { enumerable: true, get() { evaluated = true; return []; } }); invalid({ ui: extra });
  assert.equal(evaluated, false);
  invalid(JSON.parse('{"__proto__":{"polluted":true}}'));
  invalid({ ui: ui({ targets: [JSON.parse('{"constructor":{}}')] }) });
  invalid({ ui: Object.create({ enabled: true }) }); invalid({ [Symbol('hidden')]: true });
  const hidden = {}; Object.defineProperty(hidden, 'policy', { value: {} }); invalid(hidden);
  invalid({ ui: () => ({}) }); assert.equal({}.polluted, undefined);
});

test('cyclic sparse and excessive configuration structures reject before compilation', () => {
  const cyclic = {}; cyclic.ui = cyclic; invalid(cyclic);
  invalid({ ui: ui({ targets: Array(1) }) });
  invalid({ ui: ui({ targets: Array.from({ length: 4097 }, (_, i) => target('m' + i)) }) });
  const deep = {}; let child = deep; for (let i = 0; i < 40; i++) child = child.next = {}; invalid({ ui: deep });
  invalid({ ui: ui({ capabilities: Array.from({ length: 4097 }, (_, i) => ({ provider: 'p', model: 'm' + i, description: '' })) }) });
});

test('compiler does not mutate deeply frozen pool targets or alias input records', () => {
  const raw = freeze({ ui: ui(), auditFile: 'C:/audit/router.jsonl' }), before = structuredClone(raw);
  const result = compilePluginConfig(raw); assert.deepEqual(raw, before); assert.ok(Object.isFrozen(result));
  assert.notEqual(result.policy.pool, raw.ui.configs[0].pool);
  assert.notEqual(result.policy.pool.targets[0], raw.ui.configs[0].pool.targets[0]);
  for (const value of [result.policy.pool, result.policy.pool.targets, ...result.policy.pool.targets]) assert.ok(Object.isFrozen(value));
});

test('disabled pools retain targets but cannot be enabled without a usable target', () => {
  for (const targets of [[], [{ ...target('m'), enabled: false }]]) {
    const value = ui({ enabled: false, targets });
    const result = compilePluginConfig({ ui: value });
    assert.deepEqual(configuredTargets(result.policy), []);
    assert.deepEqual(result.policy.pool.targets, targets);
    invalid({ ui: { ...value, enabled: true } });
  }
  const value = ui({ enabled: false, targets: [target('m')] });
  for (const enabled of [false, true]) {
    const result = compilePluginConfig({ ui: { ...value, enabled } });
    assert.deepEqual(configuredTargets(result.policy), [target('m')]);
    assert.equal(result.policy.enabled, enabled);
  }
});

const multi = (activeConfigId = 'first') => ({ schemaVersion: 8, enabled: true,
  limits: { maxActivePerModel: 1 }, activeConfigId, configs: [
    { id: 'first', name: 'First', pool: { targets: [target('m', 'low')], preference: 'balanced' } },
    { id: 'second', name: 'Second', pool: { targets: [target('m', 'high')], preference: 'quality' } },
  ], capabilities: [{ provider: 'p', model: 'm', description: 'Shared note' }] });

test('only active pool targets and terms compile; audit, limits and capabilities stay global', () => {
  for (const active of ['first', 'second']) {
    const raw = freeze({ ui: multi(active), auditFile: 'C:/global/audit.jsonl' }), before = structuredClone(raw);
    const result = compilePluginConfig(raw);
    assert.deepEqual(Object.keys(result), ['policy', 'activeConfigId', 'auditFile']);
    assert.equal(result.activeConfigId, active);
    assert.equal(result.auditFile, 'C:/global/audit.jsonl'); assert.equal(result.policy.enabled, true);
    assert.equal(result.policy.limits.maxActivePerModel, 1);
    const selected = raw.ui.configs.find(row => row.id === active).pool;
    assert.deepEqual(configuredTargets(result.policy), selected.targets);
    assert.equal(result.policy.pool.preference, selected.preference);
    assert.deepEqual(result.policy.capabilities, raw.ui.capabilities);
    assert.doesNotMatch(JSON.stringify(result.policy), /First|Second|candidateId|sources/);
    assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.policy.pool));
    assert.notEqual(result.policy.pool.targets[0], selected.targets[0]); assert.deepEqual(raw, before);
  }
  invalid({ ui: { ...multi(), auditFile: 'C:/nested/audit.jsonl' } });
  const nested = multi(); nested.configs[0].auditFile = 'C:/nested/audit.jsonl'; invalid({ ui: nested });
});

test('pool labels, order, inactive targets and inactive preferences never change compiled runtime config', () => {
  const raw = { ui: multi(), auditFile: 'C:/global/audit.jsonl' }, before = compilePluginConfig(raw);
  raw.ui.configs[0].name = '重命名当前池'; raw.ui.configs[1].name = '重命名未选中池';
  raw.ui.configs[1].pool.preference = 'economy'; raw.ui.configs[1].pool.targets[0].note = 'Inactive note';
  raw.ui.configs.reverse();
  assert.deepEqual(compilePluginConfig(raw), before); assert.equal(JSON.stringify(compilePluginConfig(raw)), JSON.stringify(before));
  raw.ui.configs.push({ id: 'third', name: 'Third', pool: { targets: [], preference: 'balanced' } });
  assert.deepEqual(compilePluginConfig(raw), before);
  raw.ui.configs = raw.ui.configs.filter(entry => entry.id === 'first');
  assert.deepEqual(compilePluginConfig(raw), before);
});

test('invalid inactive pools reject without evaluating getters', () => {
  const bad = multi(); bad.configs[1].pool.targets[0].effort = 'default'; invalid({ ui: bad });
  const duplicate = multi(); duplicate.configs[1].name = '  FIRST  '; invalid({ ui: duplicate });
  const missing = multi(); delete missing.configs[1].pool; invalid({ ui: missing });
  const removed = multi(); removed.activeConfigId = 'removed'; invalid({ ui: removed });
  const mixed = multi(); mixed.configs[1] = { id: 'second', name: 'Second', defaultModel: target('m') }; invalid({ ui: mixed });
  let evaluated = false;
  const getter = multi(); Object.defineProperty(getter.configs[1].pool.targets[0], 'note', { enumerable: true, get() { evaluated = true; return 'Label'; } });
  invalid({ ui: getter }); assert.equal(evaluated, false);
});

test('inactive edits are live-safe during preparation or active child work', () => {
  const raw = { ui: multi(), auditFile: 'C:/global/audit.jsonl' };
  const router = new LiveRouter({ readConfig: () => compilePluginConfig(raw), createJournal: () => new MemoryJournal() });
  try {
    const original = compilePluginConfig(raw), runtime = router.ensure(), initial = router.status();
    for (const pending of [false, true]) {
      router.inFlight = pending ? 0 : 1; if (pending) runtime.recovered.add('unresolved');
      raw.ui.configs[0].name = 'Renamed'; raw.ui.configs[1].pool.targets[0].model = 'inactive-model';
      const compiled = compilePluginConfig(raw);
      assert.deepEqual(compiled, original);
      assert.doesNotThrow(() => router.validateUpdate(compiled));
      assert.equal(router.ensure(), runtime); assert.equal(router.status().configuredRevision, initial.configuredRevision);
      assert.equal(router.status().configurationPending, false);
      const switched = structuredClone(raw); switched.ui.activeConfigId = 'second';
      assert.throws(() => router.validateUpdate(compilePluginConfig(switched)), { code: 'CONFIG_BUSY' });
      const manuallyChanged = structuredClone(raw); manuallyChanged.ui.configs[0].pool.targets[0].model = 'updated-model';
      assert.throws(() => router.validateUpdate(compilePluginConfig(manuallyChanged)), { code: 'CONFIG_BUSY' });
    }
    router.inFlight = 0; runtime.recovered.clear(); raw.ui.configs[0].pool.targets[0].model = 'updated-model';
    assert.doesNotThrow(() => router.validateUpdate(compilePluginConfig(raw))); assert.notEqual(router.ensure(), runtime);
    assert.equal(compilePluginConfig(raw).policy.pool.targets[0].model, 'updated-model');
  } finally { router.close(); }
});

test('pool compilation preserves LiveRouter CONFIG_BUSY, disable and global audit-path boundaries', () => {
  let raw = { ui: multi(), auditFile: 'C:/global/audit.jsonl' };
  const router = new LiveRouter({ readConfig: () => compilePluginConfig(raw), createJournal: () => new MemoryJournal() });
  try {
    const runtime = router.ensure(), initial = router.status();
    for (const pending of [false, true]) {
      router.inFlight = pending ? 0 : 1; if (pending) runtime.recovered.add('unresolved');
      raw.ui.configs[1].name = pending ? 'Inactive renamed again' : 'Inactive renamed';
      raw.ui.configs[1].pool.targets[0].note = pending ? 'Inactive note again' : 'Inactive note';
      assert.doesNotThrow(() => router.validateUpdate(compilePluginConfig(raw)));
      assert.equal(router.ensure(), runtime); assert.equal(router.status().configuredRevision, initial.configuredRevision);
      assert.equal(router.status().configurationPending, false);
      const switched = structuredClone(raw); switched.ui.activeConfigId = 'second';
      assert.throws(() => router.validateUpdate(compilePluginConfig(switched)), { code: 'CONFIG_BUSY' });
      // The same authorized targets do not turn a pool switch into a preference edit.
      switched.ui.configs[1].pool.targets = structuredClone(raw.ui.configs[0].pool.targets);
      assert.throws(() => router.validateUpdate(compilePluginConfig(switched)), { code: 'CONFIG_BUSY' });
      const preference = structuredClone(raw); preference.ui.configs[0].pool.preference = 'economy';
      assert.doesNotThrow(() => router.validateUpdate(compilePluginConfig(preference)));
      assert.equal(router.status().activeRevision, initial.activeRevision);
      for (const change of [
        value => { value.ui.limits.maxActivePerModel = 2; },
        value => { value.ui.delegationTendency = 'independent_review'; },
        value => { value.ui.configs[0].pool.instruction = 'Different instructions'; },
        value => { value.ui.configs[0].pool.experience = true; },
        value => { value.ui.configs[0].pool.targets[0].cost = 'high'; },
        value => { value.ui.capabilities[0].description = 'Updated active note'; },
        value => { value.ui.configs[0].pool.targets[0].model = 'different-global-model'; },
        value => { value.ui.configs[0].pool.targets[0].effort = 'max'; },
      ]) for (const base of [raw, preference]) {
        const changed = structuredClone(base); change(changed);
        assert.throws(() => router.validateUpdate(compilePluginConfig(changed)), { code: 'CONFIG_BUSY' });
      }
      const disabled = structuredClone(switched); disabled.ui.enabled = false;
      assert.doesNotThrow(() => router.validateUpdate(compilePluginConfig(disabled)));
      const changedAudit = { ...raw, auditFile: 'C:/other/audit.jsonl' };
      assert.throws(() => router.validateUpdate(compilePluginConfig(changedAudit)), { code: 'AUDIT_PATH_RELOAD_REQUIRED' });
    }
    router.inFlight = 0; runtime.recovered.clear(); raw.ui.activeConfigId = 'second';
    assert.doesNotThrow(() => router.validateUpdate(compilePluginConfig(raw))); assert.notEqual(router.ensure(), runtime);
    assert.equal(router.status().configuredRevision, router.status().activeRevision);
  } finally { router.close(); }
});
