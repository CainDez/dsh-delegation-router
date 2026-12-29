import test from 'node:test';
import assert from 'node:assert/strict';
import { compilePluginConfig, configuredTargets, normalizePolicy } from '../src/config.js';
import { authorizedChoices, renderGuidance } from '../src/guidance.js';
import { selectRoute } from '../src/policy.js';
import { digest, normalizeRequest } from '../src/runtime.js';
import { singlePool, target } from './pool-fixture.js';

const low = target('shared', 'low');
const high = target('shared', 'high');
const plain = target('plain');
const other = target('shared', 'low', 'q');
const compile = ui => compilePluginConfig({ ui }).policy;
function collection() {
  const ui = singlePool({ enabled: true, targets: [low, high, plain], capabilities: [
    { provider: 'p', model: 'shared', description: 'Shared analysis note', generated: 'Generated fallback' },
    { provider: 'p', model: 'plain', description: 'Plain note' },
    { provider: 'q', model: 'shared', description: 'Other provider' },
    { provider: 'p', model: 'unassigned', description: 'Not a permission' },
  ] });
  ui.configs.push({ id: 'second', name: 'Second', pool: { preference: 'quality', targets: [other, high] } });
  return ui;
}

test('one capability per provider and model covers all efforts and pools, without granting a route', () => {
  const ui = collection();
  const primary = compile(ui), secondary = compile({ ...ui, activeConfigId: 'second' });
  assert.deepEqual(configuredTargets(primary), [low, high, plain]);
  assert.deepEqual(configuredTargets(secondary), [other, high]);
  const authorization = [{ provider: 'p', model: 'shared' }, other];
  for (const policy of [primary, secondary]) {
    const text = renderGuidance({ policy, authorizedRoutes: authorization });
    assert.equal(text.split('Shared analysis note').length, 2);
    assert.doesNotMatch(text, /Not a permission|Plain note|Generated fallback/);
    assert.equal(text.includes('Other provider'), policy === secondary);
    assert.deepEqual(authorizedChoices(policy, [high]), {
      models: [high], capabilities: [ui.capabilities[0]],
      pool: { ...policy.pool, targets: [{ ...high, enabled: true }] },
    });
  }
  for (const choice of [other, target('shared'), target('shared', 'max'), target('unassigned')]) {
    assert.throws(() => selectRoute(primary, choice), { code: 'NO_ROUTE' });
  }
});

test('changes to visible notes change the revision, not the audit identity of an exact target', () => {
  const ui = collection(), before = compile(ui);
  ui.capabilities[2].description = 'Only on the second pool';
  ui.capabilities[3].description = 'Still unassigned';
  assert.equal(digest(compile(ui)), digest(before));
  ui.capabilities[0].description = 'Updated shared note';
  const after = compile(ui);
  assert.notEqual(digest(after), digest(before));
  assert.equal(digest(normalizePolicy(after)), digest(after));
  const selected = selectRoute(after, low);
  assert.match(selected.candidateId, /^route:[a-f0-9]{64}$/);
  assert.equal(selected.reason, 'explicit-model');
  assert.deepEqual(selectRoute(before, low), selected);
  assert.notEqual(selectRoute(after, high).candidateId, selected.candidateId);
  const secondary = compile({ ...ui, activeConfigId: 'second' });
  assert.notEqual(selectRoute(secondary, other).candidateId, selected.candidateId);
  assert.equal(selectRoute(secondary, high).candidateId, selectRoute(after, high).candidateId);
  assert.equal(selectRoute(after, plain).effort, null);
});

test('duplicate and malformed capability cards reject even when the model is outside the active pool', () => {
  let reads = 0;
  for (const change of [
    rows => rows.push({ ...rows[2], description: 'Duplicate' }),
    rows => { delete rows[2].description; },
    rows => { rows[3].model = ' '; },
    rows => Object.defineProperty(rows[3], 'description', { enumerable: true, get() { reads++; } }),
  ]) {
    const ui = collection(); change(ui.capabilities);
    assert.throws(() => compile(ui), { code: 'INVALID_CONFIG' });
    assert.throws(() => normalizePolicy({ pool: ui.configs[0].pool, capabilities: ui.capabilities }), { code: 'INVALID_CONFIG' });
  }
  assert.equal(reads, 0);
});

test('requests require an exact detached target and a policy revision; legacy selectors cannot supplement either', () => {
  let reads = 0;
  const policy = compile(collection());
  const task = { prompt: 'Task', description: 'Work' };
  const revision = { policy_revision: digest(policy) };
  const input = { ...task, ...revision, target: { ...low } };
  const request = normalizeRequest(input);
  input.target.model = 'later mutation';
  assert.deepEqual(request, { ...task, ...revision, target: low });
  assert.ok(Object.isFrozen(request) && Object.isFrozen(request.target));
  assert.deepEqual(normalizeRequest({ ...task, ...revision, target: plain }).target, plain);
  const getter = Object.defineProperty({ ...low }, 'effort', { enumerable: true, get() { reads++; return 'low'; } });
  const invalid = extra => assert.throws(() => normalizeRequest({ ...task, ...extra }), { code: 'INVALID_REQUEST' });
  invalid({}); invalid(revision); invalid({ target: low });
  invalid({ ...revision, role_id: 'check', level: 2 });
  for (const legacy of [{ candidate_id: 'default' }, { role_id: 'check' }, { level: 2 }, { role_id: 'check', level: 2 }]) {
    invalid({ ...revision, target: low, ...legacy });
  }
  for (const policy_revision of [undefined, null, 1, '', '  ', 'x'.repeat(129)]) invalid({ target: low, policy_revision });
  for (const target of [undefined, null, 'default', getter, { ...low, effort: undefined }, { ...low, effort: 'default' },
    { ...low, id: 'alias' }, { ...low, enabled: true }, { provider: 'p', model: 'shared' }, { ...low, effort: '' }]) {
    invalid({ ...revision, target });
  }
  assert.throws(() => selectRoute(policy), { code: 'INVALID_REQUEST' });
  assert.throws(() => selectRoute(policy, low, 'check', 1), { code: 'INVALID_REQUEST' });
  assert.equal(reads, 0);
});
