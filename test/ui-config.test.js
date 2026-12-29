import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { compilePluginConfig, normalizePolicy, configuredTargets, modelTarget } from '../src/config.js';
import { LiveRouter } from '../src/live-router.js';
import { MemoryJournal } from './memory-journal.js';

// Shell Node cannot read Electron's app.asar. This structural mock only loads the
// module; compiler tests below exercise the real implementation, not a mock.
const mockSource = 'function node(type, fields = {}) { const value = { type, meta: {}, ...fields }; for (const name of ["default", "description", "required", "step", "min", "max", "volatile"]) value[name] = function(arg = true) { const meta = { ...this.meta, [name]: arg }; if (name === "default" && arguments.length === 1) meta[name] = arguments[0]; return { ...this, meta }; }; return value; } export default { object: dict => node("object", { dict }), array: inner => node("array", { inner }), union: values => node("union", { list: values.map(value => typeof value === "object" ? value : node("const", { value })) }), string: () => node("string"), number: () => node("number"), boolean: () => node("boolean"), any: () => node("any") };';
const mockUrl = 'data:text/javascript,' + encodeURIComponent(mockSource);
const hook = registerHooks({ resolve(specifier, context, next) { return specifier === '@deepseek-ai/schemastery' ? { url: mockUrl, shortCircuit: true } : next(specifier, context); } });
let RouterConfig;
try { ({ RouterConfig } = await import('../src/ui-config.js')); } finally { hook.deregister(); }

const candidate = (id = 'fast', effort = 'low') => ({ id, name: id, provider: 'p', model: 'm', effort, description: '' });
const ui = ({ enabled = true, limits, ...preset } = {}) => ({ schemaVersion: 6, enabled, limits, activeConfigId: 'main', configs: [
  { id: 'main', name: 'Main', candidates: [candidate(), candidate('deep', 'high')], defaultCandidateId: 'fast', ...preset }
] });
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

test('schema describes direct selection, shared notes and the migration boundary', () => {
  assert.match(RouterConfig.dict.ui.meta.description, /schemaVersion 7.*defaultModel.*模型能力说明/);
  assert.doesNotMatch(RouterConfig.dict.ui.meta.description, /schemaVersion [345]/);
  assert.match(RouterConfig.dict.ui.meta.description, /schemaVersion 6/);
  assert.match(RouterConfig.dict.ui.meta.description, /delegation_config/);
  assert.doesNotMatch(RouterConfig.dict.ui.meta.description, /生成草稿|草稿池/);
  assert.match(RouterConfig.dict.ui.meta.description, /单模型并发上限和元数据超时由所有预设共享/);
  assert.doesNotMatch(RouterConfig.dict.ui.meta.description, /policy|别名/);
});

test('the absent entry initializes a fresh empty configuration; explicit empty sources reject', () => {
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

test('v6 default and unused options compile to identical exact model choices', () => {
  const raw = ui({ limits: { maxActivePerModel: 1 } });
  const result = compilePluginConfig({ ui: raw });
  assert.deepEqual(result.policy, normalizePolicy({ enabled: true, defaultModel: modelTarget(candidate()), manualModels:[modelTarget(candidate('deep','high'))], capabilities:[], limits: raw.limits }));
  assert.equal(result.policy.defaultModel.effort, 'low');
  assert.deepEqual(configuredTargets(result.policy).map(item => item.effort), ['low', 'high']);
  assert.deepEqual(Object.keys(result), ['policy']);
});

test('unknown entry and configuration fields reject', () => {
  for (const raw of [{ extra: ui() }, { extra: undefined }, { extra: null }, { ui: ui(), extra: undefined }]) invalid(raw);
  for (const value of [{ schemaVersion: 0 }, { schemaVersion: 3, extra: true }, { candidates: [] }]) invalid({ ui: value });
});

test('audit path remains an independent optional field', () => {
  assert.equal(compilePluginConfig({ ui: ui(), auditFile: '' }).auditFile, undefined);
  assert.equal(compilePluginConfig({ ui: ui(), auditFile: 'C:/audit.jsonl' }).auditFile, 'C:/audit.jsonl');
  assert.equal(compilePluginConfig({ auditFile: 'C:/audit.jsonl' }).auditFile, 'C:/audit.jsonl');
  invalid({ ui: ui(), auditFile: 2 });
});

test('precise effort including null is retained; missing, default, unknown fields and invalid references reject', () => {
  assert.equal(compilePluginConfig({ ui: ui({ candidates: [candidate('fast', null)] }) }).policy.defaultModel.effort, null);
  for (const extra of [
    { candidates: [{ ...candidate(), effort: undefined }] }, { candidates: [candidate('fast', '')] }, { candidates: [candidate('fast', 'default')] },
    { candidates: [{ ...candidate(), provider: undefined }] },
    { candidates: [{ ...candidate(), name: '' }] }, { candidates: [{ ...candidate(), description: 'multi\nline' }] },
    { candidates: [{ ...candidate(), unknown: true }] }, { candidates: [candidate(), candidate()] },
    { defaultCandidateId: 'missing' }, { defaultCandidateId: undefined }, { limits: { unknown: 1 } },
    { unknown: true }
  ]) invalid({ ui: ui(extra) });
  for (const raw of [null, [], { ui: null }, { ui: [] }, { ui: 'text' }, { auditFile: 2 }, { unknown: true }, { ui: { schemaVersion: 9 } }]) invalid(raw);
});

test('descriptor-first copying rejects getters, functions, pollution and hidden or symbol data', () => {
  let evaluated = false; const raw = {};
  Object.defineProperty(raw, 'ui', { enumerable: true, get() { evaluated = true; return ui(); } }); invalid(raw);
  const nested = candidate(); Object.defineProperty(nested, 'effort', { enumerable: true, get() { evaluated = true; return 'low'; } }); invalid({ ui: ui({ candidates: [nested] }) });
  const old = {}; Object.defineProperty(old, 'models', { enumerable: true, get() { evaluated = true; return []; } }); invalid({ ui: old });
  assert.equal(evaluated, false);
  invalid(JSON.parse('{"__proto__":{"polluted":true}}'));
  invalid({ ui: ui({ candidates: [JSON.parse('{"constructor":{}}')] }) });
  invalid({ ui: Object.create({ enabled: true }) }); invalid({ [Symbol('hidden')]: true });
  const hidden = {}; Object.defineProperty(hidden, 'policy', { value: {} }); invalid(hidden);
  invalid({ ui: () => ({}) }); assert.equal({}.polluted, undefined);
});

test('cyclic sparse and excessive configuration structures reject before compilation', () => {
  const cyclic = {}; cyclic.ui = cyclic; invalid(cyclic);
  invalid({ ui: ui({ candidates: Array(1) }) }); invalid({ ui: ui({ candidates: Array(129).fill(candidate()) }) });
  const deep = {}; let child = deep; for (let i = 0; i < 40; i++) child = child.next = {}; invalid({ ui: deep });
  invalid({ ui: { schemaVersion: 3, models: Array(1025).fill({ id: 'old' }) } });
});

test('compiler does not mutate deeply frozen candidates or alias input records', () => {
  const raw = freeze({ ui: ui(), auditFile: 'C:/audit/router.jsonl' }), before = structuredClone(raw);
  const result = compilePluginConfig(raw); assert.deepEqual(raw, before); assert.ok(Object.isFrozen(result));
  assert.notEqual(result.policy.defaultModel, raw.ui.configs[0].candidates[0]); assert.ok(Object.isFrozen(result.policy.defaultModel));
});

test('disabled presets do not receive implicit candidates or defaults', () => {
  for (const candidates of [[], [candidate()]]) {
    const value = ui({ enabled: false, candidates, defaultCandidateId: undefined });
    const result = compilePluginConfig({ ui: value });
    assert.deepEqual(configuredTargets(result.policy), candidates.map(modelTarget));
    assert.equal(Object.hasOwn(result.policy, 'defaultModel'), false);
    invalid({ ui: { ...value, enabled: true } });
  }
});

const multi = (activeConfigId = 'first') => ({ schemaVersion: 6, enabled: true,
  limits: { maxActivePerModel: 1 }, activeConfigId, configs: [
    { id: 'first', name: '任意预设 First', defaultCandidateId: 'fast', candidates: ui().configs[0].candidates },
    { id: 'second', name: '任意预设 Second', defaultCandidateId: 'deep', candidates: [{ ...candidate(), name: 'Preset-specific name' }, candidate('deep', 'high')] },
  ] });
const routePool = policy => new Set(configuredTargets(policy));

test('active preset supplies its own default, archive labels are absent, audit and limits stay global', () => {
  const first = compilePluginConfig({ ui: multi() }).policy;
  for (const active of ['first', 'second']) {
    const raw = freeze({ ui: multi(active), auditFile: 'C:/global/audit.jsonl' }), before = structuredClone(raw);
    const result = compilePluginConfig(raw);
    assert.deepEqual(Object.keys(result), ['policy', 'auditFile']);
    assert.equal(result.auditFile, 'C:/global/audit.jsonl'); assert.equal(result.policy.enabled, true);
    assert.equal(result.policy.limits.maxActivePerModel, 1);
    assert.deepEqual(routePool(result.policy), routePool(first));
    assert.equal(result.policy.defaultModel.effort, active === 'first' ? 'low' : 'high');
    assert.doesNotMatch(JSON.stringify(result.policy), /Preset-specific name|candidateId|sources/);
    assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.policy.defaultModel));
    assert.notEqual(result.policy.defaultModel, raw.ui.configs.find(row => row.id === active).candidates[0]); assert.deepEqual(raw, before);
  }
  invalid({ ui: { ...multi(), auditFile: 'C:/nested/audit.jsonl' } });
  const nested = multi(); nested.configs[0].auditFile = 'C:/nested/audit.jsonl'; invalid({ ui: nested });
});

test('preset metadata, order, inactive profiles and inactive defaults never change compiled runtime config', () => {
  const raw = { ui: multi(), auditFile: 'C:/global/audit.jsonl' }, before = compilePluginConfig(raw);
  raw.ui.configs[0].name = '重命名当前预设'; raw.ui.configs[1].name = '重命名未选中预设';
  raw.ui.configs[1].defaultCandidateId = 'fast'; raw.ui.configs[1].candidates[1].name = 'Inactive label';
  raw.ui.configs.reverse();
  assert.deepEqual(compilePluginConfig(raw), before); assert.equal(JSON.stringify(compilePluginConfig(raw)), JSON.stringify(before));
  raw.ui.configs.push({ id: 'third', name: 'Third', candidates: [] });
  assert.deepEqual(compilePluginConfig(raw), before);
  raw.ui.configs = raw.ui.configs.filter(entry => entry.id === 'first');
  assert.deepEqual(compilePluginConfig(raw), before);
});

test('invalid inactive presets reject without evaluating getters', () => {
  const bad = multi(); bad.configs[1].candidates[0].effort = 'default'; invalid({ ui: bad });
  const duplicate = multi(); duplicate.configs[1].name = '  任意预设 FIRST  '; invalid({ ui: duplicate });
  const missing = multi(); missing.configs[1].defaultCandidateId = 'missing'; invalid({ ui: missing });
  const removed = multi(); removed.activeConfigId = 'removed'; invalid({ ui: removed });
  invalid({ ui: { schemaVersion: 4, activeConfigId: 'old', configs: [{ id: 'old', name: 'Old', policy: ui() }] } });
  let evaluated = false;
  const getter = multi(); Object.defineProperty(getter.configs[1].candidates[0], 'name', { enumerable: true, get() { evaluated = true; return 'Label'; } });
  invalid({ ui: getter }); assert.equal(evaluated, false);
});

test('inactive edits are live-safe during preparation or active child work', () => {
  const raw = { ui: { schemaVersion: 6, enabled: true, activeConfigId: 'first', configs: [
    { id: 'first', name: 'First', candidates: [candidate()], defaultCandidateId: 'fast' },
    { id: 'second', name: 'Second', candidates: [candidate('other', 'high')], defaultCandidateId: 'other' },
  ] }, auditFile: 'C:/global/audit.jsonl' };
  const router = new LiveRouter({ readConfig: () => compilePluginConfig(raw), createJournal: () => new MemoryJournal() });
  try {
    const original = compilePluginConfig(raw), runtime = router.ensure(), initial = router.status();
    for (const pending of [false, true]) {
      router.inFlight = pending ? 0 : 1; if (pending) runtime.recovered.add('unresolved');
      raw.ui.configs[0].name = 'Renamed'; raw.ui.configs[1].candidates[0].model = 'inactive-model';
      const compiled = compilePluginConfig(raw);
      assert.deepEqual(compiled, original);
      assert.doesNotThrow(() => router.validateUpdate(compiled));
      assert.equal(router.ensure(), runtime); assert.equal(router.status().configuredRevision, initial.configuredRevision);
      assert.equal(router.status().configurationPending, false);
      const switched = structuredClone(raw); switched.ui.activeConfigId = 'second';
      assert.throws(() => router.validateUpdate(compilePluginConfig(switched)), { code: 'CONFIG_BUSY' });
      const manuallyChanged = structuredClone(raw); manuallyChanged.ui.configs[0].candidates[0].model = 'updated-model';
      assert.throws(() => router.validateUpdate(compilePluginConfig(manuallyChanged)), { code: 'CONFIG_BUSY' });
    }
    router.inFlight = 0; runtime.recovered.clear(); raw.ui.configs[0].candidates[0].model = 'updated-model';
    assert.doesNotThrow(() => router.validateUpdate(compilePluginConfig(raw))); assert.notEqual(router.ensure(), runtime);
    assert.equal(compilePluginConfig(raw).policy.defaultModel.model, 'updated-model');
  } finally { router.close(); }
});

test('preset compilation preserves LiveRouter CONFIG_BUSY, disable and global audit-path boundaries', () => {
  let raw = { ui: multi(), auditFile: 'C:/global/audit.jsonl' };
  const router = new LiveRouter({ readConfig: () => compilePluginConfig(raw), createJournal: () => new MemoryJournal() });
  try {
    const runtime = router.ensure(), initial = router.status();
    for (const pending of [false, true]) {
      router.inFlight = pending ? 0 : 1; if (pending) runtime.recovered.add('unresolved');
      raw.ui.configs[1].name = pending ? 'Inactive renamed again' : 'Inactive renamed';
      raw.ui.configs[1].candidates[0].name = pending ? 'Inactive label again' : 'Inactive label';
      assert.doesNotThrow(() => router.validateUpdate(compilePluginConfig(raw)));
      assert.equal(router.ensure(), runtime); assert.equal(router.status().configuredRevision, initial.configuredRevision);
      assert.equal(router.status().configurationPending, false);
      const switched = structuredClone(raw); switched.ui.activeConfigId = 'second';
      assert.throws(() => router.validateUpdate(compilePluginConfig(switched)), { code: 'CONFIG_BUSY' });
      for (const change of [
        value => { value.ui.limits.maxActivePerModel = 2; },
        value => { value.ui.configs[0].candidates[0].model = 'different-global-model'; },
        value => { value.ui.configs[0].candidates[0].effort = 'max'; },
      ]) { const changed = structuredClone(raw); change(changed); assert.throws(() => router.validateUpdate(compilePluginConfig(changed)), { code: 'CONFIG_BUSY' }); }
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
