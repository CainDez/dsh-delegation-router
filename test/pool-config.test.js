import test from 'node:test';
import assert from 'node:assert/strict';
import { compilePluginConfig, configuredTargets, initialConfig, normalizeConfigSets,
  normalizePolicy, poolDraft, toDirectConfig } from '../src/config.js';

const low = { provider: 'p', model: 'code', effort: 'low' };
const high = { ...low, effort: 'high' };
const plain = { provider: 'p', model: 'plain', effort: null };
const other = { ...low, provider: 'q' };
const pricing = { currency: 'USD', input: 0, output: 4.5, cacheRead: 0.01, cacheWrite: 1 };
const pool = () => ({ preference: 'balanced', targets: [
  { ...low, billing: 'api', cost: 'medium', note: 'Small tasks', pricing: { ...pricing } },
  { ...plain, enabled: false }, { ...high, enabled: true },
] });
const classic = () => ({ id: 'classic', name: 'Classic', defaultModel: other, manualModels: [low, plain],
  roles: [{ id: 'work', name: 'Work', levels: [{ name: 'Small', criteria: 'One change', ...low }] }] });
const collection = () => ({ schemaVersion: 8, enabled: true, activeConfigId: 'auto', configs: [
  { id: 'auto', name: 'Pool', pool: pool() }, classic(),
], capabilities: [
  { provider: 'p', model: 'code', description: '', generated: 'Reviewed summary', basis: 'Published metadata',
    sources: [{ presetId: 'classic', presetName: 'Classic', id: 'old', name: 'Old', effort: 'high', description: 'Archived' }] },
  { provider: 'p', model: 'plain', description: 'Disabled' },
  { provider: 'q', model: 'code', description: 'User note', generated: 'Generated note' },
] });
const compile = ui => compilePluginConfig({ ui }).policy;
const invalid = raw => {
  for (const check of [normalizeConfigSets, compile, toDirectConfig]) assert.throws(() => check(raw), { code: 'INVALID_CONFIG' });
};

test('v8 compiles a frozen pool with defaults, enabled triples and only their active capability layers', () => {
  const ui = collection(), snapshot = structuredClone(ui);
  assert.equal(initialConfig().schemaVersion, 7);
  assert.equal(toDirectConfig(ui), ui);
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
  assert.doesNotMatch(JSON.stringify(policy), /sources|Archived|Disabled|Classic/);
  for (const value of [policy, policy.pool, policy.pool.targets, policy.pool.targets[0], policy.pool.targets[0].pricing,
    policy.capabilities, policy.capabilities[0], ...configuredTargets(policy)]) assert.ok(Object.isFrozen(value));
  ui.configs[0].pool.targets[0].pricing.input = 100;
  assert.equal(policy.pool.targets[0].pricing.input, 0);
  const direct = compile({ ...ui, activeConfigId: 'classic' });
  assert.equal(direct.pool, undefined);
  assert.deepEqual(configuredTargets(direct), [other, low, plain]);
  assert.deepEqual(direct.capabilities.at(-1), ui.capabilities.at(-1));
  assert.equal(JSON.stringify(normalizePolicy(direct)), JSON.stringify(direct));
});

test('a disabled or inactive pool can be empty, but cannot be activated without an enabled choice', () => {
  for (const targets of [[], [{ ...high, enabled: false }]]) {
    const ui = collection(); ui.configs[0].pool.targets = targets;
    invalid(ui);
    assert.throws(() => normalizePolicy({ enabled: true, pool: ui.configs[0].pool }), { code: 'INVALID_CONFIG' });
    assert.deepEqual(configuredTargets(compile({ ...ui, enabled: false })), []);
    assert.deepEqual(compile({ ...ui, activeConfigId: 'classic' }).defaultModel, other);
  }
});

test('strict preset and policy unions reject legacy keys on pools and forbid v8-only fields in v7', () => {
  for (const key of ['roles', 'manualModels', 'defaultModel', 'candidates', 'defaultCandidateId']) {
    const ui = collection(); ui.configs[0][key] = undefined; invalid(ui);
    assert.throws(() => normalizePolicy({ pool: pool(), [key]: undefined }), { code: 'INVALID_CONFIG' });
  }
  const ui = collection(); ui.configs[1].pool = undefined; invalid(ui);
  invalid({ ...initialConfig(), configs: [{ ...initialConfig().configs[0], pool: pool() }] });
  for (const field of ['basis', 'generated']) {
    invalid({ ...initialConfig(), capabilities: [{ provider: 'p', model: 'code', description: '', [field]: 'Test' }] });
  }
  assert.throws(() => normalizePolicy({ pool: pool(), capabilities: collection().capabilities }), { code: 'INVALID_CONFIG' });
});

test('strict v8 field validation covers inactive targets, costs, nullable efforts and text boundaries', () => {
  const bad = fn => { const ui = collection(); ui.activeConfigId = 'classic'; fn(ui.configs[0].pool, ui.capabilities[0]); invalid(ui); };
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
  for (const patch of [{ generated: 'x'.repeat(1001) }, { basis: 'x'.repeat(501) }, { generated: null }, { description: undefined }]) {
    bad((pool, row) => Object.assign(row, patch));
  }
  const ui = collection();
  Object.assign(ui.configs[0].pool, { preference: 'custom', instruction: 'x'.repeat(500), experience: true, retentionDays: 365 });
  Object.assign(ui.capabilities[0], { generated: 'x'.repeat(1000), basis: 'x'.repeat(500) });
  assert.equal(compile(ui).pool.retentionDays, 365);
  let reads = 0;
  bad(pool => Object.defineProperty(pool.targets[0].pricing, 'input', { get() { reads++; } }));
  bad((pool, row) => Object.defineProperty(row, 'basis', { get() { reads++; } }));
  assert.equal(reads, 0);
});

test('poolDraft copies v6 aliases and v7 roles, leaves manual-only triples off and validates exact selections', () => {
  const legacy = { schemaVersion: 6, activeConfigId: 'a', enabled: true, configs: [{ id: 'a', name: 'A', defaultCandidateId: 'm0',
    candidates: [low, high, low, plain].map((row, i) => ({ ...row, name: `Model ${i}`, id: `m${i}` })),
    roles: [{ id: 'work', name: 'Work', levels: [{ name: 'Complex', criteria: 'Large', candidateId: 'm1' }] }] }] };
  for (const sets of [legacy, toDirectConfig(legacy)]) {
    const saved = structuredClone(sets);
    assert.deepEqual(poolDraft(sets, ['a']), { preference: 'balanced', experience: false, retentionDays: 90,
      targets: [{ ...low, enabled: true }, { ...high, enabled: true }, { ...plain, enabled: false }] });
    assert.deepEqual(sets, saved);
    for (const ids of ['a', ['A'], ['a', 'missing'], Array(2)]) assert.throws(() => poolDraft(sets, ids), { code: 'INVALID_CONFIG' });
  }
  assert.deepEqual(poolDraft(collection(), ['classic']).targets,
    [{ ...other, enabled: true }, { ...low, enabled: true }, { ...plain, enabled: false }]);
  assert.deepEqual(poolDraft(collection(), []), { preference: 'balanced', experience: false, retentionDays: 90, targets: [] });
});

test('poolDraft never revives explicit exclusions in either merge order and returns detached editable pricing', () => {
  const ui = collection();
  Object.assign(ui.configs[0].pool, { preference: 'quality', instruction: 'Prefer review', experience: true, retentionDays: 42 });
  ui.configs.push({ id: 'extra', name: 'Extra', pool: { preference: 'custom', targets: [plain, { ...low, enabled: false }] } });
  const snapshot = structuredClone(ui);
  const single = poolDraft(ui, ['auto']);
  assert.equal(single.preference, 'quality'); assert.equal(single.retentionDays, 42);
  single.targets[0].pricing.input = 21;
  for (const ids of [['auto', 'extra', 'classic'], ['classic', 'extra', 'auto']]) {
    const draft = poolDraft(ui, ids);
    assert.equal(draft.targets.length, 4); assert.equal(draft.experience, false);
    assert.deepEqual(new Set(configuredTargets({ pool: draft })), new Set([high, other]));
    const item = draft.targets.find(row => row.pricing);
    assert.equal(item.enabled, false); assert.deepEqual(item.pricing, pricing);
    item.pricing.output = 99; draft.targets.length = 0;
  }
  assert.deepEqual(ui, snapshot);
});
