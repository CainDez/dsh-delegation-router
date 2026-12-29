import test from 'node:test';
import assert from 'node:assert/strict';
import { compilePluginConfig, configuredTargets, normalizeConfigSets, normalizePolicy, poolDraft } from '../src/config.js';
import { target } from './pool-fixture.js';

const low = target('code', 'low');
const high = target('code', 'high');
const plain = target('plain');
const other = target('code', 'low', 'q');
const pricing = { currency: 'USD', input: 0, output: 4.5, cacheRead: 0.01, cacheWrite: 1 };
const pool = () => ({ preference: 'balanced', targets: [
  { ...low, billing: 'api', cost: 'medium', note: 'Small tasks', pricing: { ...pricing } },
  { ...plain, enabled: false }, { ...high, enabled: true },
] });
const collection = () => ({ schemaVersion: 8, enabled: true, activeConfigId: 'auto', configs: [
  { id: 'auto', name: 'Pool', pool: pool() },
  { id: 'backup', name: 'Backup', pool: { preference: 'economy', targets: [other, low, plain] } },
], capabilities: [
  { provider: 'p', model: 'code', description: '', generated: 'Reviewed summary', basis: 'Published metadata' },
  { provider: 'p', model: 'plain', description: 'Disabled' },
  { provider: 'q', model: 'code', description: 'User note', generated: 'Generated note' },
] });
const compile = ui => compilePluginConfig({ ui }).policy;
const invalid = raw => {
  for (const check of [normalizeConfigSets, compile]) assert.throws(() => check(raw), { code: 'INVALID_CONFIG' });
};

test('v8 compiles a frozen pool with defaults, enabled triples and only their active capability layers', () => {
  const ui = collection(), snapshot = structuredClone(ui);
  const normalized = normalizeConfigSets(ui), policy = compile(ui);
  assert.deepEqual(normalizeConfigSets(normalized), normalized);
  assert.deepEqual(ui, snapshot);
  assert.deepEqual(policy.pool, { ...pool(), experience: false, retentionDays: 90,
    targets: pool().targets.map(row => ({ enabled: true, ...row })) });
  assert.deepEqual(configuredTargets(policy), [low, high]);
  assert.deepEqual(configuredTargets(ui.configs[0]), [low, high]);
  assert.deepEqual(policy.capabilities, [{ provider: 'p', model: 'code', description: '', generated: 'Reviewed summary', basis: 'Published metadata' }]);
  assert.deepEqual(normalizePolicy({ ...policy, capabilities: [...policy.capabilities, ui.capabilities[1]] }), policy);
  assert.equal(JSON.stringify(normalizePolicy(policy)), JSON.stringify(policy));
  assert.doesNotMatch(JSON.stringify(policy), /Disabled|User note|Backup/);
  for (const value of [policy, policy.pool, policy.pool.targets, policy.pool.targets[0], policy.pool.targets[0].pricing,
    policy.capabilities, policy.capabilities[0], ...configuredTargets(policy)]) assert.ok(Object.isFrozen(value));
  ui.configs[0].pool.targets[0].pricing.input = 100;
  assert.equal(policy.pool.targets[0].pricing.input, 0);
  const backup = compile({ ...ui, activeConfigId: 'backup' });
  assert.equal(backup.pool.preference, 'economy');
  assert.deepEqual(configuredTargets(backup), [other, low, plain]);
  assert.deepEqual(backup.capabilities, ui.capabilities);
  assert.equal(JSON.stringify(normalizePolicy(backup)), JSON.stringify(backup));
});

test('a disabled or inactive pool can be empty, but cannot be activated without an enabled choice', () => {
  for (const targets of [[], [{ ...high, enabled: false }]]) {
    const ui = collection(); ui.configs[0].pool.targets = targets;
    invalid(ui);
    assert.throws(() => normalizePolicy({ enabled: true, pool: ui.configs[0].pool }), { code: 'INVALID_CONFIG' });
    assert.deepEqual(configuredTargets(compile({ ...ui, enabled: false })), []);
    assert.deepEqual(configuredTargets(compile({ ...ui, activeConfigId: 'backup' })), [other, low, plain]);
  }
});

test('every entry and explicit policy requires a pool; mixed documents and legacy fields reject', () => {
  for (const policy of [{}, { enabled: false }, { pool: null }, { pool: { targets: [low] } }, { defaultModel: low }]) {
    assert.throws(() => normalizePolicy(policy), { code: 'INVALID_CONFIG' });
  }
  for (const entry of [{}, { pool: null }, { pool: undefined }, { defaultModel: low }, { pool: { targets: [low] } }]) {
    const ui = collection(); ui.configs[1] = { id: 'backup', name: 'Backup', ...entry }; invalid(ui);
    assert.throws(() => poolDraft(ui, ['auto']), { code: 'INVALID_CONFIG' });
  }
  for (const key of ['roles', 'manualModels', 'defaultModel', 'candidates', 'defaultCandidateId', 'migration']) {
    const ui = collection(); ui.configs[0][key] = undefined; invalid(ui);
    assert.throws(() => normalizePolicy({ pool: pool(), [key]: undefined }), { code: 'INVALID_CONFIG' });
  }
  for (const sources of [undefined, [], [{ presetId: 'backup', presetName: 'Backup', id: 'old', name: 'Old', effort: null }]]) {
    const ui = collection(); ui.capabilities[0].sources = sources; invalid(ui);
    assert.throws(() => normalizePolicy({ pool: pool(), capabilities: ui.capabilities }), { code: 'INVALID_CONFIG' });
  }
});

test('strict v8 field validation covers inactive targets, costs, nullable efforts and text boundaries', () => {
  const bad = fn => { const ui = collection(); ui.activeConfigId = 'backup'; fn(ui.configs[0].pool, ui.capabilities[0]); invalid(ui); };
  for (const patch of [
    { targets: null }, { targets: [low, { ...low, enabled: false }] }, { unknown: true }, { experience: null },
    { preference: undefined }, { preference: 'fast' }, { instruction: 'x'.repeat(501) }, { instruction: 'two\nlines' },
    ...[null, 0, -1, 1.1, 366, '90'].map(retentionDays => ({ retentionDays })),
  ]) bad(pool => Object.assign(pool, patch));
  for (const patch of [
    { provider: '' }, { model: ' ' }, { effort: undefined }, { effort: 'default' }, { enabled: null }, { enabled: 1 },
    { cost: 'moderate' }, { billing: 'paid' }, { note: 'x'.repeat(501) }, { pricing: null }, { id: 'legacy' },
    ...[{ currency: 'usd' }, { currency: 'US' }, { currency: 'ABCD' }, { input: -1 }, { output: undefined },
      { input: '1' }, { cacheRead: null }, { cacheWrite: Infinity }, { unknown: 0 }].map(p => ({ pricing: { ...pricing, ...p } })),
  ]) bad(pool => Object.assign(pool.targets[1], patch));
  for (const patch of [{ generated: 'x'.repeat(1001) }, { basis: 'x'.repeat(501) }, { description: 'x'.repeat(1001) },
    { generated: null }, { description: undefined }, { effort: null }]) {
    bad((pool, row) => Object.assign(row, patch));
  }
  const ui = collection();
  Object.assign(ui.configs[0].pool, { preference: 'custom', instruction: 'x'.repeat(500), experience: true, retentionDays: 365 });
  Object.assign(ui.capabilities[0], { generated: 'x'.repeat(1000), description: 'x'.repeat(1000), basis: 'x'.repeat(500) });
  ui.configs[0].pool.targets[0].note = 'x'.repeat(500);
  assert.equal(compile(ui).pool.retentionDays, 365);
  let reads = 0;
  bad(pool => Object.defineProperty(pool.targets[0].pricing, 'input', { get() { reads++; } }));
  bad((pool, row) => Object.defineProperty(row, 'basis', { get() { reads++; } }));
  assert.equal(reads, 0);
});

test('poolDraft selects exact pool ids, deduplicates repeated selections and starts empty without a selection', () => {
  const ui = collection();
  for (const ids of ['auto', ['AUTO'], ['auto', 'missing'], Array(2)]) {
    assert.throws(() => poolDraft(ui, ids), { code: 'INVALID_CONFIG' });
  }
  assert.deepEqual(poolDraft(ui, ['backup', 'backup']), { preference: 'economy', experience: false, retentionDays: 90,
    targets: [other, low, plain].map(row => ({ ...row, enabled: true })) });
  assert.deepEqual(poolDraft(collection(), []), { preference: 'balanced', experience: false, retentionDays: 90, targets: [] });
});

test('target and capability lists accept 4096 items but reject overflow, including merged pools', () => {
  const ui = collection();
  const targets = Array.from({ length: 4096 }, (_, i) => target(`model-${i}`));
  ui.configs[0].pool.targets = targets;
  ui.capabilities = targets.map(({ provider, model }) => ({ provider, model, description: 'Note' }));
  const policy = compile(ui);
  assert.equal(policy.pool.targets.length, 4096);
  assert.equal(policy.capabilities.length, 4096);
  assert.equal(poolDraft(ui, ['auto']).targets.length, 4096);
  assert.throws(() => poolDraft(ui, ['auto', 'backup']), { code: 'INVALID_CONFIG' });
  invalid({ ...ui, capabilities: [...ui.capabilities, { provider: 'q', model: 'extra', description: 'Extra' }] });
  targets.push(other); invalid(ui);
});

test('poolDraft never revives explicit exclusions in either merge order and returns detached editable pricing', () => {
  const ui = collection();
  Object.assign(ui.configs[0].pool, { preference: 'quality', instruction: 'Prefer review', experience: true, retentionDays: 42 });
  ui.configs.push({ id: 'extra', name: 'Extra', pool: { preference: 'custom', targets: [plain, { ...low, enabled: false }] } });
  const snapshot = structuredClone(ui);
  const single = poolDraft(ui, ['auto']);
  assert.equal(single.preference, 'quality'); assert.equal(single.retentionDays, 42);
  single.targets[0].pricing.input = 21;
  for (const ids of [['auto', 'extra', 'backup'], ['backup', 'extra', 'auto']]) {
    const draft = poolDraft(ui, ids);
    assert.equal(draft.preference, 'balanced'); assert.equal(draft.retentionDays, 90);
    assert.equal(Object.hasOwn(draft, 'instruction'), false);
    assert.equal(draft.targets.length, 4); assert.equal(draft.experience, false);
    assert.deepEqual(new Set(configuredTargets({ pool: draft })), new Set([high, other]));
    const item = draft.targets.find(row => row.pricing);
    assert.equal(item.enabled, false); assert.deepEqual(item.pricing, pricing);
    item.pricing.output = 99; draft.targets.length = 0;
  }
  assert.deepEqual(ui, snapshot);
});
