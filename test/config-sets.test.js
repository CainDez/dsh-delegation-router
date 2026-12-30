import test from 'node:test';
import assert from 'node:assert/strict';
import { compilePluginConfig, initialConfig, normalizePolicy, normalizeConfigSets, configuredTargets } from '../src/config.js';
import { target } from './pool-fixture.js';

const entry = (id = 'one', name = 'One', targets = [target('model')]) => ({ id, name, pool: { targets, preference: 'balanced' } });
const sets = (configs = [entry()]) => ({ schemaVersion: 8, enabled: true, activeConfigId: configs[0]?.id, configs });
const compileStoredConfig = ui => compilePluginConfig({ ui }).policy;
const invalid = raw => {
  assert.throws(() => normalizeConfigSets(raw), { code: 'INVALID_CONFIG' });
  assert.throws(() => compileStoredConfig(raw), { code: 'INVALID_CONFIG' });
};
function frozen(value) {
  if (value && typeof value === 'object') { assert.ok(Object.isFrozen(value)); Object.values(value).forEach(frozen); }
}

test('only an absent document initializes the empty balanced pool; older documents are not upgraded', () => {
  const empty = { schemaVersion: 8, delegationTendency: 'balanced', activeConfigId: 'pool-1', capabilities: [],
    configs: [{ id: 'pool-1', name: 'Default pool', pool: { targets: [], preference: 'balanced' } }] };
  assert.deepEqual(initialConfig(), empty);
  assert.deepEqual(normalizeConfigSets(), normalizeConfigSets(empty));
  assert.deepEqual(compileStoredConfig(), normalizePolicy());
  assert.deepEqual(compileStoredConfig(empty), normalizePolicy());
  for (const value of [null, {}, [], false, 'text', { schemaVersion: 8 }, { ...sets(), candidates: [] }]) invalid(value);
  for (const schemaVersion of [undefined, 3, 4, 5, 6, 7, 9, '8']) invalid({ ...sets(), schemaVersion });
  const header = { id: 'one', name: 'One' };
  invalid({ ...sets(), schemaVersion: 6, configs: [{ ...header, defaultCandidateId: 'a',
    candidates: [{ id: 'a', name: 'A', ...target('m') }] }] });
  invalid({ ...sets(), schemaVersion: 7, configs: [{ ...header, defaultModel: target('m') }] });
});

test('delegation tendency is shared, strict, and absent v8 fields retain the original policy shape', () => {
  const raw = sets([entry(), entry('two', 'Two')]);
  const old = compileStoredConfig(raw);
  assert.equal(normalizeConfigSets(raw).delegationTendency, 'autonomous');
  assert.equal(Object.hasOwn(old, 'delegationTendency'), false);
  assert.deepEqual(compileStoredConfig({ ...raw, delegationTendency: 'autonomous' }), old);
  for (const delegationTendency of ['conservative', 'balanced', 'proactive', 'independent_review']) {
    const policy = compileStoredConfig({ ...raw, delegationTendency, activeConfigId: 'two' });
    assert.deepEqual(policy, { ...old, delegationTendency });
    assert.deepEqual(normalizePolicy(policy), policy);
  }
  for (const delegationTendency of [null, undefined, 1, [], 'quality', 'proactive ', '__proto__']) {
    invalid({ ...raw, delegationTendency });
    assert.throws(() => normalizePolicy({ ...old, delegationTendency }), { code: 'INVALID_CONFIG' });
  }
  raw.configs[1].pool.delegationTendency = 'balanced'; invalid(raw);
});

test('routing limits accept only per-model capacity and metadata timeout within bounds', () => {
  assert.deepEqual(compileStoredConfig(sets()).limits, { maxActivePerModel: 8, metadataTimeoutMs: 5000 });
  const limits = { maxActivePerModel: 3, metadataTimeoutMs: 15000 };
  assert.deepEqual(compileStoredConfig({ ...sets(), limits }).limits, limits);
  for (const limits of [{ maxActivePerModel: 1, metadataTimeoutMs: 1 }, { maxActivePerModel: 1000000, metadataTimeoutMs: 600000 }]) {
    assert.deepEqual(compileStoredConfig({ ...sets(), limits }).limits, limits);
  }
  for (const limits of [{ maxActivePerModel: 0 }, { maxActivePerModel: 1000001 }, { metadataTimeoutMs: 600001 },
    { metadataTimeoutMs: 0 }, { metadataTimeoutMs: '5000' }, { maxActivePerModel: 1.5 }]) invalid({ ...sets(), limits });
  for (const retired of [{ maxPendingStarts: 32 }, { maxCreationsPerParent: 64 }]) {
    invalid({ ...sets(), limits: { ...limits, ...retired } });
  }
});

test('only the active pool contributes targets and normalization neither mutates nor aliases the input', () => {
  const first = entry('one', '  手动选择  ', [target('shared', 'low')]);
  const second = entry('two', 'Two', [target('shared', 'high'), target('only-two')]);
  const raw = sets([first, second]);
  const before = structuredClone(raw), normalized = normalizeConfigSets(raw);
  frozen(normalized); assert.deepEqual(raw, before); assert.deepEqual(normalizeConfigSets(normalized), normalized);
  assert.equal(normalized.configs[0].name, '手动选择');
  assert.notEqual(normalized.configs[0].pool.targets[0], first.pool.targets[0]);
  assert.deepEqual(configuredTargets(compileStoredConfig(raw)), first.pool.targets);
  raw.activeConfigId = 'two';
  assert.deepEqual(configuredTargets(compileStoredConfig(raw)), second.pool.targets);
});

test('inactive pools require complete, unique triples and dense target arrays', () => {
  const inactive = targets => sets([entry(), entry('two', 'Two', targets)]);
  const missing = inactive([]); delete missing.configs[1].pool.targets; invalid(missing);
  const model = target('m');
  for (const targets of [null, {}, Array(1), Object.assign(Array(1), { 4294967295: model }), [model, model],
    [{ ...model, effort: 'default' }], [{ ...model, effort: undefined }], [{ ...model, model: undefined }],
    [{ provider: 'p', model: 'm' }]]) invalid(inactive(targets));
});

test('32 pools can each hold 128 targets independently', () => {
  const configs = Array.from({ length: 32 }, (_, i) => entry(`pool-${i}`, `Pool ${i}`,
    Array.from({ length: 128 }, (_, j) => target(`model-${i}-${j}`))));
  const raw = { ...sets(configs), activeConfigId: 'pool-31' };
  assert.equal(normalizeConfigSets(raw).configs.length, 32);
  assert.deepEqual(configuredTargets(compileStoredConfig(raw)), configs[31].pool.targets);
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

test('pool ids are safe case-sensitive strings; names trim and compare under toLowerCase without scene restrictions', () => {
  for (const id of ['A.z_9-1', 'a'.repeat(120), 'constructor', '0']) assert.equal(normalizeConfigSets(sets([entry(id)])).activeConfigId, id);
  assert.equal(normalizeConfigSets(sets([entry('a', 'First'), entry('A', 'Second')])).configs.length, 2);
  invalid(sets([entry('same', 'First'), entry('same', 'Second')]));
  for (const id of [undefined, null, 0, '', '-one', '_one', '.one', 'one/two', 'one:two', 'one two', '中文', ' a', 'a\n', 'a'.repeat(121)]) invalid(sets([{ ...entry(), id }]));
  assert.equal(normalizeConfigSets(sets([entry('a', '  ' + '中'.repeat(120) + '  ')])).configs[0].name.length, 120);
  for (const name of [undefined, null, 4, '', '   ', 'a'.repeat(121), 'a\nb', 'a\tb', 'a\x00b', 'a\x7fb']) invalid(sets([{ ...entry('a'), name }]));
  invalid(sets([entry('a', ' One '), entry('b', 'one')])); invalid(sets([entry('a', 'É'), entry('b', 'é')]));
  assert.equal(normalizeConfigSets(sets([entry('a', 'é'), entry('b', 'e\u0301')])).configs.length, 2);
});

test('strict storage rejects global defaults and per-pool settings', () => {
  for (const extra of [{ defaultCandidateId: 'fixed' }, { auditFile: 'audit' }, { scenario: 'anything' }, { unknown: undefined }]) invalid({ ...sets(), ...extra });
  for (const key of ['overrides', 'policy', 'provider', 'model', 'effort', 'enabled', 'limits', 'auditFile', 'capabilities', 'unknown']) {
    invalid(sets([entry(), { ...entry('two', 'Two'), [key]: undefined }]));
  }
  for (const enabled of [null, 1, 'true']) invalid({ ...sets(), enabled });
});

test('descriptor-first validation never evaluates accessors, including inactive pools', () => {
  let reads = 0;
  const getter = (target, key, raw) => { Object.defineProperty(target, key, { enumerable: true, get() { reads++; throw Error('getter executed'); } }); invalid(raw); };
  const root = sets(); getter(root, 'schemaVersion', root);
  const pool = sets(); getter(pool.configs[0].pool.targets[0], 'model', pool);
  const active = sets(); getter(active, 'activeConfigId', active);
  const name = sets(); getter(name.configs[0], 'name', name);
  const inactive = sets([entry('a', 'Active'), entry('b', 'Inactive')]);
  getter(inactive.configs[1].pool.targets[0], 'effort', inactive);
  const array = sets(); getter(array.configs, '0', array); assert.equal(reads, 0);
});

test('unsafe keys, hidden data, symbols, exotic prototypes and non-JSON values always reject', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) { const raw = sets(); Object.defineProperty(raw.configs[0], key, { enumerable: true, value: {} }); invalid(raw); }
  const symbol = sets(); symbol.configs[0][Symbol('hidden')] = true; invalid(symbol);
  const hidden = sets(); Object.defineProperty(hidden.configs[0], 'hidden', { value: true }); invalid(hidden);
  const prototype = sets(); Object.setPrototypeOf(prototype.configs[0], { inherited: true }); invalid(prototype);
  const array = sets(); Object.setPrototypeOf(array.configs, null); invalid(array);
  for (const value of [() => {}, Symbol('x'), 1n, NaN, Infinity, new Date()]) invalid(sets([entry('one', 'One', [value])]));
  const nullRoot = Object.assign(Object.create(null), sets()); assert.equal(normalizeConfigSets(nullRoot).configs.length, 1); assert.equal({}.polluted, undefined);
});

test('cycles, sparse arrays, custom array fields and structural exhaustion reject', () => {
  const cycle = sets(); cycle.configs[0].pool.targets = [cycle]; invalid(cycle);
  const sparse = sets(); sparse.configs = [entry(), , entry('b', 'B')]; invalid(sparse);
  const custom = sets(); custom.configs.extra = entry(); invalid(custom);
  const deep = sets(); let child = deep; for (let i = 0; i < 40; i++) child = child.unknown = {}; invalid(deep);
  const huge = sets(); huge.configs[0].unknown = Array(4096).fill(Array(64).fill(0)); invalid(huge);
});
