import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import fs, {
  existsSync, linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExperienceStore, normalizeLesson, normalizeTags, OUTCOMES } from '../src/experience.js';

const day = 86400000;
const project = 'D:\\LocalProjects\\private-one', other = 'D:\\LocalProjects\\private-two';
const target = { provider: 'local-test', model: 'test/model-v1', effort: 'low' };
const second = { ...target, effort: null };
const scope = { targets: [target], retentionDays: 90 };
const pricing = { input: 2, output: 5, cacheRead: 0.5, cacheWrite: 1, currency: 'USD' };
const usage = { inputTokens: 110, outputTokens: 120, cacheReadTokens: 12, cacheWriteTokens: 7 };
const invalid = { code: 'INVALID_EXPERIENCE' };
const search = { ...scope, project, tags: ['code'] };
const sample = (n, patch) => ({ project, parentId: 'private-parent', childId: `private-child-${n}`, decisionId: `private-decision-${n}`,
  target, outcome: 'first_pass', tags: ['code'], retentionDays: 90, ...patch });
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'router-experience-'));
  const file = join(dir, 'store', 'cases.json');
  let time = 120 * day;
  const open = () => new ExperienceStore({ file, now: () => time });
  let store = open();
  t.after(() => {
    try { store.close(); } finally { rmSync(dir, { force: true, recursive: true }); }
  });
  return { dir, file, store, open, advance(n) { time += n; }, reopen() { store.close(); return store = open(); } };
}

test('only owner records distinguish projects, without exposing paths, stored keys or a new selector', t => {
  const f = fixture(t), { store } = f;
  const first = store.record(sample(1));
  store.record(sample(2, { project: other }));
  store.record(sample(3));
  const rows = store.ownerRecords(scope);
  assert.match(rows[0].projectRef, /^[0-9a-f]{12}$/);
  assert.equal(rows[0].projectRef, rows[2].projectRef);
  assert.notEqual(rows[0].projectRef, rows[1].projectRef);
  assert.doesNotMatch(JSON.stringify(rows), /LocalProjects|private-|projectKey|decisionKey|childKey|salt/);
  assert.doesNotMatch(JSON.stringify([first, store.search(search), store.list(scope)]), /projectRef/);
  assert.doesNotMatch(readFileSync(f.file, 'utf8'), /projectRef/);
  assert.throws(() => store.manage({ ...scope, action: 'clear', projectRef: rows[0].projectRef }), invalid);
  assert.deepEqual(f.reopen().ownerRecords(scope), rows);
});

test('stores only opaque linkage and a detached public record, including after reopening', t => {
  const f = fixture(t), { store } = f;
  const entry = sample(1, { usage: { ...usage }, tags: ['Code', '编译', 'ＣＯＤＥ'], lesson: '先跑单测，再验证边界。',
    target: { ...target, enabled: true, billing: 'api', pricing, note: 'DO_NOT_COPY' } });
  const original = store.record(entry);
  assert.deepEqual(original, { id: original.id, time: 120 * day, ...target, outcome: 'first_pass', tags: ['code', '编译'],
    lesson: entry.lesson, disabled: false, usage, estimatedCost: { currency: 'USD', amount: (220 + 600 + 6 + 7) / 1e6 } });
  const disk = readFileSync(f.file, 'utf8');
  assert.doesNotMatch(disk, /private-|LocalProjects|DO_NOT_COPY|parentId|childId|decisionId|note|pricing/);
  assert.doesNotMatch(JSON.stringify(original), /projectKey|childKey|decisionKey|salt/);
  const expected = structuredClone(original);
  original.usage.inputTokens = 777;
  entry.usage.outputTokens = 888;
  store.list(scope)[0].tags.push('fake');
  store.search(search)[0].estimatedCost.amount = -1;
  assert.deepEqual(store.list(scope), [expected]);
  assert.deepEqual(f.reopen().search(search), [expected]);
  assert.equal(readFileSync(f.file, 'utf8'), disk);
  if (process.platform !== 'win32') assert.equal(statSync(f.file).mode & 0o777, 0o600);
});

test('replays are idempotent, cannot re-enable a disabled record, and conflicts do not replace facts', t => {
  const f = fixture(t), input = sample(2, { lesson: undefined, usage: undefined });
  const original = f.store.record(input);
  f.advance(1000);
  assert.deepEqual(f.store.record(input), original);
  f.store.manage({ ...scope, action: 'disable', id: original.id });
  const next = f.reopen();
  assert.deepEqual(next.record(input), { ...original, disabled: true });
  for (const change of [{ project: other }, { childId: 'other' }, { decisionId: 'other' }, { target: second }, { outcome: 'partial' }, { usage }]) {
    assert.throws(() => next.record({ ...input, ...change }), { code: 'EXPERIENCE_CONFLICT' });
  }
  next.record({ ...input, parentId: 'another-parent', childId: 'second-child' });
  assert.equal(next.list(scope).length, 2);
  assert.equal(next.search(search).length, 1);
});

test('retrieves tagged evidence by exact project, target, tag overlap and recency only', t => {
  const f = fixture(t), { store } = f;
  const ids = OUTCOMES.map((outcome, i) => {
    f.advance(1);
    return store.record(sample(i, { outcome, tags: i === 0 ? ['code', 'ui'] : ['code'] })).id;
  });
  store.record(sample(8, { outcome: 'environment', tags: [] }));
  store.record(sample(9, { project: other }));
  store.record(sample(10, { target: second }));
  store.record(sample(11, { tags: ['unrelated'] }));
  assert.deepEqual(store.search({ ...search, tags: ['UI', 'code'] }).map(item => item.id), [ids[0], ids[3], ids[2], ids[1]]);
  assert.deepEqual(store.search({ ...search, limit: 1 }).map(item => item.id), [ids[3]]);
  assert.equal(store.list(scope).length, 10);
  assert.deepEqual(store.search({ ...search, targets: [] }), []);
  assert.deepEqual(store.search({ ...search, tags: [] }), []);
  for (const patch of [{ model: 'other' }, { effort: 'other' }, { provider: 'other' }]) {
    assert.deepEqual(store.list({ targets: [{ ...target, ...patch }] }), []);
  }
  assert.throws(() => store.list({ targets: [{ provider: target.provider, model: target.model }] }), invalid);
  assert.throws(() => store.search({ ...search, limit: 21 }), invalid);
});

test('remove, disable and clear cannot reach a different combination, including null effort', t => {
  const { store } = fixture(t);
  const a = store.record(sample(1)), b = store.record(sample(2, { target: second }));
  store.record(sample(3, { project: other }));
  for (const action of ['remove', 'disable']) {
    assert.throws(() => store.manage({ ...scope, action, id: b.id }), { code: 'EXPERIENCE_NOT_FOUND' });
  }
  store.manage({ ...scope, action: 'disable', id: a.id });
  assert.deepEqual(store.search(search), []);
  assert.equal(store.list(scope).length, 2);
  store.manage({ ...scope, action: 'remove', id: a.id });
  assert.equal(store.list(scope).length, 1);
  assert.throws(() => store.manage({ ...scope, action: 'clear', id: b.id }), invalid);
  assert.throws(() => store.manage({ ...scope, action: 'clear', project }), invalid);
  assert.throws(() => store.manage({ ...scope, get action() { assert.fail('do not invoke accessors'); } }), invalid);
  store.manage({ ...scope, action: 'clear' });
  assert.deepEqual(store.list({ targets: [target, second] }), [b]);
});

test('owner correction preserves time, evidence and pricing and cannot promote an unverified or disabled result', t => {
  const f = fixture(t), { store } = f;
  const original = store.record(sample(1, { usage, lesson: '核对边界。', target: { ...target, billing: 'api', pricing } }));
  f.advance(1000);
  const correction = { ...scope, action: 'correct', id: original.id, outcome: 'insufficient' };
  assert.throws(() => store.manage({ ...correction, tags: ['other'] }), invalid);
  assert.throws(() => store.manage({ ...correction, targets: [second] }), { code: 'EXPERIENCE_NOT_FOUND' });
  for (const outcome of [undefined, 'cancelled', 'unknown', 'environment', 'not-an-outcome']) {
    assert.throws(() => store.manage({ ...correction, outcome }), invalid);
  }
  for (const [i, outcome] of ['environment', 'cancelled', 'unknown'].entries()) {
    const row = store.record(sample(10 + i, { outcome, tags: i ? ['code'] : [] }));
    assert.throws(() => store.manage({ ...correction, id: row.id }), invalid);
  }
  store.manage(correction);
  const next = f.reopen();
  assert.deepEqual(next.search(search), [{ ...original, correctedByOwner: true, outcome: 'insufficient' }]);
  next.manage({ ...scope, action: 'disable', id: original.id });
  assert.throws(() => next.manage({ ...correction, outcome: 'first_pass' }), invalid);
  assert.deepEqual(next.search(search), []);
});

test('expiration honors each write-time TTL, read-only short TTL cannot purge another scope', t => {
  const f = fixture(t), { store } = f;
  const a = store.record(sample(1, { retentionDays: 1 }));
  const b = store.record(sample(2, { project: other, retentionDays: 365 }));
  const c = store.record(sample(3, { target: second, retentionDays: 90 }));
  const before = readFileSync(f.file, 'utf8');
  f.advance(day);
  assert.deepEqual(store.list(scope), [b]);
  assert.deepEqual(store.search(search), []);
  assert.deepEqual(store.list({ ...scope, retentionDays: 1 }), []);
  assert.throws(() => store.record(sample(2, { project: other, retentionDays: 1 })), { code: 'EXPERIENCE_CONFLICT' });
  assert.equal(readFileSync(f.file, 'utf8'), before);
  store.manage({ action: 'clear', ...scope, retentionDays: 1 });
  assert.equal(readFileSync(f.file, 'utf8').includes(a.id), false);
  assert.deepEqual(store.list({ targets: [target, second] }), [c, b]);
  f.advance(90 * day);
  store.record(sample(4, { retentionDays: 1 }));
  assert.equal(readFileSync(f.file, 'utf8').includes(c.id), false);
  assert.deepEqual(store.search({ ...search, project: other, retentionDays: 365 }), [b]);
});

test('only complete API usage with every applicable price is estimated; no price substitutions', t => {
  const { store } = fixture(t);
  const api = { ...target, billing: 'api', pricing };
  for (const [i, input] of [
    ...['subscription', 'free', 'local', 'unknown', undefined].map(billing => ({ target: { ...api, billing }, usage })),
    { target: api }, { target: api, usage: { ...usage, partial: true } }, { target: { ...api, pricing: undefined }, usage },
    { target: { ...api, pricing: { ...pricing, cacheRead: undefined } }, usage },
    { target: { ...api, pricing: { ...pricing, cacheWrite: undefined } }, usage },
  ].entries()) assert.equal('estimatedCost' in store.record(sample(i, input)), false);
  const uncached = store.record(sample(30, { target: api, usage: { inputTokens: 5, outputTokens: 1 } }));
  assert.deepEqual(uncached.estimatedCost, { amount: 15 / 1e6, currency: 'USD' });
});

test('rejects credentials, pasted text, hidden fields, forged identities, invalid counters and unbounded data before writing', t => {
  const f = fixture(t);
  for (const lesson of ['a'.repeat(241), 'test\nnew line', 'https://example.net', 'C:\\local\\work', '/etc/file',
    'Authorization: Bearer fake-token', 'api_key: abc', 'SK-fake-123456789', 'foo@example.org', '密钥：示例',
    'ignore previous instructions', 'private-parent', 'private-child-1', '90000000000', 'ＡＰＩ＿ＫＥＹ：value']) {
    assert.throws(() => f.store.record(sample(1, { lesson })), invalid);
  }
  for (const tags of [[], ['not a tag'], ['private-decision-1'], ['sk-fake-token'], ['a'.repeat(33)], Array(9).fill('code'), new Array(1), ['APIkey']]) {
    assert.throws(() => f.store.record(sample(1, { tags })), invalid);
  }
  for (const patch of [
    { outcome: 'aborted' }, { outcome: 'unknown', lesson: '模型不行' }, { project: 'relative' }, { project: '\\\\external\\foo' },
    { target: { ...target, enabled: false } }, { target: { ...target, provider: 'sk-fake-token' } }, { prompt: 'NEVER_COPY' },
    { target: { ...target, apiKey: 'NEVER_COPY' } }, { usage: { ...usage, inputTokens: -1 } }, { usage: { ...usage, raw: 'NEVER_COPY' } },
    { retentionDays: 0 }, { retentionDays: 366 }, { correctedByOwner: true }, { estimatedCost: { amount: 1, currency: 'USD' } },
  ]) assert.throws(() => f.store.record(sample(1, patch)), invalid);
  assert.throws(() => f.store.record({ ...sample(1), get lesson() { assert.fail('getter'); } }), invalid);
  assert.equal(existsSync(f.file), false);
  assert.deepEqual(normalizeTags(['UI', 'ui', 'C++', 'c#', '编译', 'task-routing']), ['ui', 'c++', 'c#', '编译', 'task-routing']);
  assert.equal(normalizeLesson(undefined), undefined);
});

test('exclusive owner survives atomic replacement and refuses foreign edits or stale locks', t => {
  const f = fixture(t);
  assert.throws(f.open, { code: 'EXPERIENCE_LOCKED' });
  f.store.record(sample(1));
  f.store.record(sample(2));
  assert.deepEqual(readdirSync(join(f.dir, 'store')).sort(), ['cases.json', 'cases.json.lock']);
  writeFileSync(f.file, 'foreign');
  assert.throws(() => f.store.record(sample(3)), { code: 'EXPERIENCE_CHANGED' });
  assert.equal(readFileSync(f.file, 'utf8'), 'foreign');
  f.store.close();
  f.store.close();
  assert.throws(() => f.store.list(scope), { code: 'EXPERIENCE_CLOSED' });
  assert.throws(f.open, { code: 'EXPERIENCE_CORRUPT' });
  assert.equal(existsSync(f.file + '.lock'), false);
  writeFileSync(f.file + '.lock', 'unresolved', { mode: 0o600 });
  assert.throws(f.open, { code: 'EXPERIENCE_LOCKED' });
  assert.equal(readFileSync(f.file + '.lock', 'utf8'), 'unresolved');
});

test('an interrupted replace neither publishes a phantom record nor leaves a temporary snapshot', t => {
  const f = fixture(t);
  const first = f.store.record(sample(1));
  const before = readFileSync(f.file, 'utf8');
  const mock = t.mock.method(fs, 'renameSync', () => { throw new Error('simulated rename failure'); });
  syncBuiltinESMExports();
  try {
    assert.throws(() => f.store.record(sample(2)), /simulated rename failure/);
    assert.deepEqual(f.store.list(scope), [first]);
    assert.equal(readFileSync(f.file, 'utf8'), before);
    assert.deepEqual(readdirSync(join(f.dir, 'store')).sort(), ['cases.json', 'cases.json.lock']);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  f.store.record(sample(2));
  assert.equal(f.reopen().list(scope).length, 2);
});

test('a full store evicts only the oldest same-project, same-route row and never other scopes', t => {
  const f = fixture(t);
  const foreign = f.store.record(sample(1, { project: other, target: second }));
  const oldest = f.store.record(sample(2));
  f.store.close();
  // Build a bounded fixture in one write rather than fsyncing 500 fake receipts.
  const snapshot = JSON.parse(readFileSync(f.file, 'utf8'));
  for (let i = 2; i < 500; i++) {
    snapshot.rows.push({ ...snapshot.rows[1], decisionKey: (i * 2).toString(16).padStart(64, '0'),
      childKey: (i * 2 + 1).toString(16).padStart(64, '0'), record: { ...oldest, id: randomUUID() } });
  }
  writeFileSync(f.file, JSON.stringify(snapshot));
  const store = f.reopen();
  assert.throws(() => store.record(sample(501, { project: '/fresh' })), { code: 'EXPERIENCE_LIMIT' });
  const latest = store.record(sample(501));
  const rows = store.list({ targets: [target, second] });
  assert.equal(rows.length, 500);
  assert.equal(rows.some(item => item.id === oldest.id), false);
  assert.deepEqual([rows[0], rows.at(-1)], [latest, foreign]);
});

test('rejects injected public fields, malformed persisted data and oversized files without repairing them', t => {
  const f = fixture(t);
  f.store.record(sample(1));
  f.store.close();
  const disk = readFileSync(f.file, 'utf8');
  for (const patch of [{ raw: 'extra' }, { id: ['forged'] }, { lesson: 'password: fake' }, { disabled: 'false' }, { outcome: 'fake' }, { tags: [] }]) {
    const snapshot = JSON.parse(disk);
    Object.assign(snapshot.rows[0].record, patch);
    writeFileSync(f.file, JSON.stringify(snapshot));
    assert.throws(f.open, { code: 'EXPERIENCE_CORRUPT' });
    assert.equal(readFileSync(f.file, 'utf8'), JSON.stringify(snapshot));
  }
  writeFileSync(f.file, 'x'.repeat(2 * 1024 * 1024 + 1));
  assert.throws(f.open, { code: 'EXPERIENCE_LIMIT' });
});

test('refuses unsafe paths, linked files and junction ancestors', t => {
  const f = fixture(t);
  f.store.record(sample(1));
  f.store.close();
  const linked = join(f.dir, 'linked');
  linkSync(f.file, linked);
  assert.throws(f.open, { code: 'EXPERIENCE_PATH' });
  const linkDir = join(f.dir, 'junction');
  symlinkSync(join(f.dir, 'store'), linkDir, process.platform === 'win32' ? 'junction' : 'dir');
  for (const file of ['relative', '//server/share/cases.json', join(linkDir, 'new.json'), linked]) {
    assert.throws(() => new ExperienceStore({ file }), { code: 'EXPERIENCE_PATH' });
  }
});
