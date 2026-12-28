import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ReservationLedger } from '../src/ledger.js';
import { FileJournal } from '../src/journal.js';
import { MemoryJournal } from './memory-journal.js';

const limits = { maxActivePerModel: 2 };
const ledger = extra => new ReservationLedger({ ...limits, ...extra });
const record = (status, extra = {}) => ({ decisionId: 'decision-1', candidateId: 'a', parentId: 'parent', policyRevision: 'revision', modelId: 'a', provider: 'provider-a', model: 'model-a', effort: 'low', kind: 'subagent', time: 0, status, ...extra });
function temporary(t) { const dir = mkdtempSync(join(tmpdir(), 'dsh-router-audit-test-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return join(dir, 'audit.jsonl'); }

test('ledger reservation transitions keep one model slot until settlement or rejection', () => {
  const l = ledger(), r = l.reserve('parent', 'a'), s = l.state('parent');
  assert.deepEqual([...s.active.values()], [{ modelId: 'a', status: 'pending' }]);
  l.accept(r, 'child');
  assert.deepEqual([...s.active.values()], [{ modelId: 'a', status: 'active', childId: 'child' }]);
  assert.throws(() => l.accept(r, 'again'), { code: 'RESERVATION_STATE' });
  l.settle('parent', 'child');
  assert.equal(s.active.size, 0);
  const rejected = l.reserve('parent', 'b'); l.reject(rejected); l.reject(rejected);
  assert.equal(s.active.size, 0);
  assert.throws(() => l.accept(rejected, 'late'), { code: 'RESERVATION_STATE' });
});

test('ledger limits reservations per parent and model, not across 33 pending models', () => {
  const l = ledger({ maxActivePerModel: 1 });
  const reservations = Array.from({ length: 33 }, (_, i) => l.reserve('p1', 'm' + i));
  assert.equal(l.state('p1').active.size, 33);
  assert.throws(() => l.reserve('p1', 'm0'), { code: 'MODEL_CAPACITY' });
  assert.doesNotThrow(() => l.reserve('p2', 'm0'));
  l.accept(reservations[0], 'child');
  assert.throws(() => l.reserve('p1', 'm0'), { code: 'MODEL_CAPACITY' });
  l.settle('p1', 'child');
  assert.doesNotThrow(() => l.reserve('p1', 'm0'));
});

test('pause status is read-only, including for previously unseen parents', () => {
  const l = ledger();
  assert.equal(l.isPaused('unseen'), false);
  assert.equal(l.parents.size, 0);
  l.pause('paused');
  assert.equal(l.isPaused('paused'), true);
  assert.equal(l.isPaused('unseen'), false);
  assert.equal(l.parents.size, 1);
});

test('unknown creation effects pause the parent even when the pending reservation is released', () => {
  const l = ledger(), r = l.reserve('parent', 'a');
  l.unknown(r);
  assert.equal(l.isPaused('parent'), true);
  assert.equal(l.state('parent').active.size, 0);
  assert.throws(() => l.reserve('parent', 'b'), { code: 'RECOVERY_REQUIRED' });
});

test('recovery pauses only unresolved intent/accepted/unknown, never settled or rejected history', () => {
  for (const status of ['intent', 'accepted', 'unknown']) {
    const l = ledger();
    const records = status === 'intent' ? [record('intent')] : [record('intent'), record(status, status === 'accepted' ? { childId: 'child' } : {})];
    assert.deepEqual([...l.recover(records)], ['decision-1']);
    assert.throws(() => l.reserve('parent', 'a'), { code: 'RECOVERY_REQUIRED' });
    assert.doesNotThrow(() => l.reserve('other-parent', 'a'));
  }
  const settled = ledger({ maxActivePerModel: 1 });
  assert.equal(settled.recover([record('intent'), record('accepted', { childId: 'child' }), record('settled', { childId: 'child' })]).size, 0);
  assert.equal(settled.state('parent').paused, false);
  assert.doesNotThrow(() => settled.reserve('parent', 'a'));
  const rejected = ledger(); rejected.recover([record('intent'), record('rejected')]);
  assert.doesNotThrow(() => rejected.reserve('parent', 'a'));
});

test('recovery rejects corrupt status and incomplete identity rather than silently reopening quota', () => {
  for (const records of [[null], [record('accpted')], [record('intent', { decisionId: '' })], [record('intent', { parentId: '' })]]) {
    assert.throws(() => ledger().recover(records), { code: 'AUDIT_CORRUPT' });
  }
});

test('recovery rejects missing candidate identities and unknown audit fields', () => {
  for (const extra of [{candidateId:undefined},{candidateId:''},{candidateId:'x'.repeat(121)},{kind:'teammate'},{unexpected:'value'}]) {
    assert.throws(()=>ledger().recover([record('intent',extra)]),{code:'AUDIT_FORMAT_UNSUPPORTED'});
  }
});

test('recovery refuses identity drift and impossible state transitions for a decision', () => {
  for (const records of [
    [record('intent'), record('accepted', { parentId: 'other-parent', childId: 'child' })],
    [record('intent'), record('accepted', { modelId: 'b', childId: 'child' })],
    [record('intent'), record('accepted', { candidateId: 'b', childId: 'child' })],
    [record('intent'), record('accepted', { childId: 'child' }), record('rejected')],
  ]) assert.throws(() => ledger().recover(records), { code: 'AUDIT_CORRUPT' });
});

test('MemoryJournal snapshots detach all record objects', () => {
  const j = new MemoryJournal(), input = { ...record('intent'), nested: { value: 1 } };
  j.append(input); input.nested.value = 2;
  const snapshot = j.load(); assert.equal(snapshot[0].nested.value, 1);
  snapshot[0].nested.value = 3; assert.equal(j.load()[0].nested.value, 1);
});

test('FileJournal persists parseable append records and releases its own lock on close', t => {
  const file = temporary(t), j = new FileJournal(file);
  try {
    assert.ok(existsSync(file + '.lock'));
    j.append(record('intent')); j.append(record('accepted', { childId: 'child' }));
    assert.deepEqual(j.load().map(r => r.status), ['intent', 'accepted']);
    assert.equal(readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 2);
    assert.throws(() => new FileJournal(file), { code: 'AUDIT_LOCKED' });
  } finally { j.close(); }
  assert.equal(existsSync(file + '.lock'), false);
  const reopened = new FileJournal(file); try { assert.equal(reopened.load().length, 2); } finally { reopened.close(); }
  assert.throws(() => j.append(record('intent')), { code: 'AUDIT_CLOSED' });
  assert.doesNotThrow(() => j.close());
});

test('FileJournal does not bypass crash ownership locks or delete a foreign replacement lock', t => {
  const file = temporary(t); writeFileSync(file + '.lock', '{"owner":"crashed-process"}');
  assert.throws(() => new FileJournal(file), { code: 'AUDIT_LOCKED' });
  assert.equal(JSON.parse(readFileSync(file + '.lock', 'utf8')).owner, 'crashed-process');
  rmSync(file + '.lock');
  const j = new FileJournal(file);
  writeFileSync(file + '.lock', '{"owner":"replacement"}');
  assert.throws(() => j.close(), { code: 'AUDIT_LOCKED' });
  assert.equal(JSON.parse(readFileSync(file + '.lock', 'utf8')).owner, 'replacement');
});

test('FileJournal fails closed on torn JSON and cleans the lock on failed construction', t => {
  const file = temporary(t); writeFileSync(file, JSON.stringify(record('intent')) + '\n{"partial":');
  assert.throws(() => new FileJournal(file), { code: 'AUDIT_CORRUPT' });
  assert.equal(existsSync(file + '.lock'), false);
});

test('FileJournal rejects relative paths and non-file destinations', t => {
  assert.throws(() => new FileJournal('relative-audit.jsonl'), { code: 'AUDIT_PATH' });
  const file = temporary(t); mkdirSync(file);
  assert.throws(() => new FileJournal(file), { code: 'AUDIT_PATH' });
});
