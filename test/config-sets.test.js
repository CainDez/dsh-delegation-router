import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePolicy, normalizeConfigSets, configuredTargets, modelTarget } from '../src/config.js';
import { compileStoredConfig } from './preset-fixture.js';

const candidate = (id = 'fixed') => ({ id, name: 'Global ' + id, provider: 'provider-' + id, model: 'model-' + id, effort: null, description: 'Global description' });
const entry = (id = 'one', name = 'One', extra) => ({ id, name, defaultCandidateId: 'fixed', candidates: [candidate()], ...extra });
const sets = (configs = [entry()]) => ({ schemaVersion: 6, enabled: true, activeConfigId: configs[0]?.id, configs });
const invalid = raw => {
  assert.throws(() => normalizeConfigSets(raw), { code: 'INVALID_CONFIG' });
  assert.throws(() => compileStoredConfig(raw), { code: 'INVALID_CONFIG' });
};
function frozen(value) {
  if (value && typeof value === 'object') { assert.ok(Object.isFrozen(value)); Object.values(value).forEach(frozen); }
}

test('only an absent document initializes empty; old schemas and top-level candidates reject', () => {
  assert.deepEqual(compileStoredConfig(), normalizePolicy());
  assert.equal(normalizeConfigSets().schemaVersion, 7);
  for (const value of [null, {}, [], false, 'text', { schemaVersion: 6 }, { ...sets(), candidates: [] },
    { schemaVersion: 3, enabled: false, candidates: [] }, { ...sets(), schemaVersion: 4 }, { ...sets(), schemaVersion: 5 }, { ...sets(), schemaVersion: undefined }]) invalid(value);
});
test('v6 only accepts per-model capacity and metadata timeout as routing limits', () => {
  assert.deepEqual(compileStoredConfig(sets()).limits, { maxActivePerModel: 8, metadataTimeoutMs: 5000 });
  const limits = { maxActivePerModel: 3, metadataTimeoutMs: 15000 };
  assert.deepEqual(compileStoredConfig({ ...sets(), limits }).limits, limits);
  for (const retired of [{ maxPendingStarts: 32 }, { maxCreationsPerParent: 64 }]) {
    invalid({ ...sets(), limits: { ...limits, ...retired } });
  }
});
const fullEntry = (id = 'one', name = 'One', candidates = [candidate('fixed')], extra) => ({ id, name, candidates, ...extra });
test('v6 compiles current full profiles independently of sibling presets', () => {
  const first = fullEntry('one', '  手动选择  ', [candidate('shared-id')], { defaultCandidateId: 'shared-id' });
  const second = fullEntry('two', 'Two', [{ ...candidate('shared-id'), model: 'another-model', effort: 'high' }, candidate('only-two')], { defaultCandidateId: 'only-two' });
  const raw = sets([first, second]);
  const before = structuredClone(raw), normalized = normalizeConfigSets(raw);
  frozen(normalized); assert.deepEqual(raw, before); assert.deepEqual(normalizeConfigSets(normalized), normalized);
  assert.equal(normalized.configs[0].name, '手动选择');
  assert.notEqual(normalized.configs[0].candidates[0], raw.configs[0].candidates[0]);
  assert.equal(Object.hasOwn(normalized, 'candidates'), false);
  assert.deepEqual(compileStoredConfig(raw).defaultModel, modelTarget(first.candidates[0]));
  assert.deepEqual(configuredTargets(compileStoredConfig(raw)), first.candidates.map(modelTarget));
  raw.activeConfigId = 'two'; assert.deepEqual(configuredTargets(compileStoredConfig(raw)), second.candidates.map(modelTarget).reverse());
});

test('v6 requires a local default only for an enabled active preset; every supplied default must be local', () => {
  const raw = sets([fullEntry('one', 'One', [candidate()], { defaultCandidateId: 'fixed' }), fullEntry('two', 'Two', [])]);
  assert.deepEqual(normalizeConfigSets(raw).configs[1], fullEntry('two', 'Two', []));
  raw.activeConfigId = 'two'; invalid(raw);
  raw.enabled = false; assert.deepEqual(configuredTargets(compileStoredConfig(raw)), []);
  assert.equal(Object.hasOwn(compileStoredConfig(raw), 'defaultModel'), false);
  raw.configs[1].candidates = [candidate('only-two')];
  invalid({ ...raw, enabled: true });
  for (const defaultCandidateId of [null, '', 'fixed', 'pool-only', 1]) {
    raw.configs[1].defaultCandidateId = defaultCandidateId; invalid(raw);
    raw.activeConfigId = 'one'; invalid(raw); raw.activeConfigId = 'two';
  }
  raw.configs[1].defaultCandidateId = 'only-two';
  assert.deepEqual(compileStoredConfig({ ...raw, enabled: true }).defaultModel, modelTarget(raw.configs[1].candidates[0]));
});

test('v6 forbids overrides and validates complete inactive profiles without evaluating getters', () => {
  const raw = () => sets([fullEntry('one', 'One', [candidate()], { defaultCandidateId: 'fixed' }), fullEntry('two', 'Two', [candidate('other')])]);
  for (const key of ['overrides', 'policy', 'limits', 'enabled', 'provider', 'model', 'effort']) {
    const value = raw(); value.configs[1][key] = undefined; invalid(value);
  }
  for (const candidates of [undefined, null, {}, Array(1), [candidate(), candidate()], [{ ...candidate(), effort: 'default' }], [{ ...candidate(), effort: undefined }], [{ ...candidate(), model: undefined }]]) {
    const value = raw(); value.configs[1].candidates = candidates; invalid(value);
  }
  const omitted = raw(); delete omitted.configs[1].candidates; invalid(omitted);
  const sparse = raw(); sparse.configs[1].candidates = Object.assign(Array(1), { 4294967295: candidate() }); invalid(sparse);
  let reads = 0; const accessor = raw();
  Object.defineProperty(accessor.configs[1].candidates[0], 'model', { enumerable: true, get() { reads++; return 'not read'; } });
  invalid(accessor); assert.equal(reads, 0);
});

test('v6 permits 32 separate 128-profile presets', () => {
  const candidates = Array.from({ length: 128 }, (_, index) => candidate('candidate-' + index));
  const configs = Array.from({ length: 32 }, (_, index) => fullEntry('preset-' + index, 'Preset ' + index,
    candidates.map(profile => ({ ...profile, name: 'Label ' + index + ' ' + profile.id })), { defaultCandidateId: candidates[index].id }));
  const raw = sets(configs); raw.activeConfigId = 'preset-31';
  const normalized = normalizeConfigSets(raw);
  assert.equal(normalized.configs.length, 32); assert.equal(Object.hasOwn(normalized, 'candidates'), false);
  assert.deepEqual(new Set(configuredTargets(compileStoredConfig(raw))), new Set(configs[31].candidates.map(modelTarget)));
  configs[0].candidates.push(candidate('excess')); invalid(raw);
});

test('configuration list requires 1–32 entries and an exact active id without fallback', () => {
  for (const count of [1, 32]) {
    const configs = Array.from({ length: count }, (_, index) => entry('id-' + index, 'Name ' + index));
    assert.equal(normalizeConfigSets(sets(configs)).configs.length, count);
  }
  invalid(sets([])); invalid(sets(Array.from({ length: 33 }, (_, index) => entry('id-' + index, 'Name ' + index))));
  for (const configs of [undefined, null, {}, 'one', Array(1)]) invalid({ ...sets(), configs });
  for (const activeConfigId of [undefined, '', 'missing', 'ONE', null, 1, ' one', 'one/two', 'x'.repeat(121)]) invalid({ ...sets(), activeConfigId });
  const omitted = sets(); delete omitted.activeConfigId; invalid(omitted);
});

test('preset ids are safe case-sensitive strings; names trim and compare under toLowerCase without scene restrictions', () => {
  for (const id of ['A.z_9-1', 'a'.repeat(120), 'constructor', '0']) assert.equal(normalizeConfigSets(sets([entry(id)])).activeConfigId, id);
  assert.equal(normalizeConfigSets(sets([entry('a', 'First'), entry('A', 'Second')])).configs.length, 2);
  invalid(sets([entry('same', 'First'), entry('same', 'Second')]));
  for (const id of [undefined, null, 0, '', '-one', '_one', '.one', 'one/two', 'one:two', 'one two', '中文', ' a', 'a\n', 'a'.repeat(121)]) invalid(sets([{ ...entry(), id }]));
  assert.equal(normalizeConfigSets(sets([entry('a', '  ' + '中'.repeat(120) + '  ')])).configs[0].name.length, 120);
  for (const name of [undefined, null, 4, '', '   ', 'a'.repeat(121), 'a\nb', 'a\tb', 'a\x00b', 'a\x7fb']) invalid(sets([{ ...entry('a'), name }]));
  invalid(sets([entry('a', ' One '), entry('b', 'one')])); invalid(sets([entry('a', 'É'), entry('b', 'é')]));
  assert.equal(normalizeConfigSets(sets([entry('a', 'é'), entry('b', 'e\u0301')])).configs.length, 2);
});

test('strict storage rejects global defaults and per-preset settings', () => {
  for (const extra of [{ defaultCandidateId: 'fixed' }, { auditFile: 'audit' }, { scenario: 'anything' }, { unknown: undefined }]) invalid({ ...sets(), ...extra });
  for (const key of ['policy', 'candidates', 'provider', 'model', 'effort', 'enabled', 'limits', 'auditFile', 'unknown']) invalid(sets([{ ...entry(), [key]: undefined }]));
  for (const overrides of [null, {}, 'text', Array(1), Array(3).fill({ id: 'fixed', name: 'Repeated' })]) invalid(sets([entry('one', 'One', { overrides })]));
  for (const enabled of [null, 1, 'true']) invalid({ ...sets(), enabled });
  for (const limits of [{ maxActivePerModel: 0 }, { metadataTimeoutMs: 600001 }]) invalid({ ...sets(), limits });
});

test('descriptor-first validation never evaluates accessors, including inactive profiles', () => {
  let reads = 0;
  const getter = (target, key, raw) => { Object.defineProperty(target, key, { enumerable: true, get() { reads++; throw Error('getter executed'); } }); invalid(raw); };
  const root = sets(); getter(root, 'schemaVersion', root);
  const pool = sets(); getter(pool.configs[0].candidates[0], 'model', pool);
  const active = sets(); getter(active, 'activeConfigId', active);
  const name = sets(); getter(name.configs[0], 'name', name);
  const inactive = sets([entry('a', 'Active'), entry('b', 'Inactive')]);
  getter(inactive.configs[1].candidates[0], 'name', inactive);
  const array = sets(); getter(array.configs, '0', array); assert.equal(reads, 0);
});

test('unsafe keys, hidden data, symbols, exotic prototypes and non-JSON values always reject', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) { const raw = sets(); Object.defineProperty(raw.configs[0], key, { enumerable: true, value: {} }); invalid(raw); }
  const symbol = sets(); symbol.configs[0][Symbol('hidden')] = true; invalid(symbol);
  const hidden = sets(); Object.defineProperty(hidden.configs[0], 'hidden', { value: true }); invalid(hidden);
  const prototype = sets(); Object.setPrototypeOf(prototype.configs[0], { inherited: true }); invalid(prototype);
  const array = sets(); Object.setPrototypeOf(array.configs, null); invalid(array);
  for (const value of [() => {}, Symbol('x'), 1n, NaN, Infinity, new Date()]) invalid(sets([entry('one', 'One', { candidates: value })]));
  const nullRoot = Object.assign(Object.create(null), sets()); assert.equal(normalizeConfigSets(nullRoot).configs.length, 1); assert.equal({}.polluted, undefined);
});

test('cycles, sparse arrays, custom array fields and structural exhaustion reject', () => {
  const cycle = sets(); cycle.configs[0].candidates = [cycle]; invalid(cycle);
  const sparse = sets(); sparse.configs = [entry(), , entry('b', 'B')]; invalid(sparse);
  const custom = sets(); custom.configs.extra = entry(); invalid(custom);
  const deep = sets(); let child = deep; for (let i = 0; i < 40; i++) child = child.unknown = {}; invalid(deep);
  const huge = sets(); huge.configs[0].unknown = Array(1024).fill(Array(64).fill(0)); invalid(huge);
});
