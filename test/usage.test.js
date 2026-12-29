import test from 'node:test';
import assert from 'node:assert/strict';
import { readUsage } from '../src/usage.js';

const target = { provider: 'test', model: 'small', effort: 'low' };
const route = { provider: target.provider, model: target.model };
const header = { origin: 'subagent', id: 'child', parentSession: 'parent', isSeeded: false };
const event = (type, data) => ({ type, data });
const request = (reason = 'initial', patch = {}) => event('request/header', {
  reason, header: { config: { ...route, reasoningEffort: target.effort, ...patch } },
});
const message = (usage, step = 1, patch = {}) => event('assistant/message', {
  turn: 1, step, usage, message: { role: 'assistant', source: { kind: 'model', ...route } }, stream: [], ...patch,
});
const attempt = (...reports) => event('assistant/attempt', { turn: 1, step: 1,
  stream: reports.map(usage => ({ type: 'chunk', chunk: { type: 'usage', usage } })) });
const start = event('turn/start', { turn: 1 });
const end = (kind = 'completed') => event('turn/end', { turn: 1, reason: { kind } });
const step = (n, ...events) => [event('step/start', { turn: 1, step: n }), ...events, event('step/end', { turn: 1, step: n })];
const usage = { inputTokens: 10, outputTokens: 8, cacheReadTokens: 3, cacheWriteTokens: 4 };
const baseline = () => [start, ...step(1, request(), message(usage)), end()];
function fixture(log = baseline(), patch = {}) {
  let disposed = 0, options;
  const events = log.map((e, seq) => ({ seq, ...e }));
  const source = { source: 'prepared', header, events, inheritedEventCount: 0, persistedEventCount: events.length,
    cursor: events.length - 1, [Symbol.dispose]() { disposed++; }, ...patch };
  const observeSession = async (id, opts) => {
    assert.equal(id, header.id);
    options = opts;
    return source;
  };
  return { read: params => readUsage({ observeSession, childId: header.id, parentId: header.parentSession, target, ...params }),
    source, get disposed() { return disposed; }, get options() { return options; } };
}
const unavailable = { code: 'CHILD_EVIDENCE_UNAVAILABLE' };

test('reads only the cold owned cut and counts disjoint counters across unchanged and changed request headers', async () => {
  const inherited = [request('initial', { provider: 'inherited' }), message({ inputTokens: 9000, outputTokens: 600 })];
  const log = [...inherited, event('session/end-seed', { inherited: true }), event('step/end', { turn: 9, step: 2 }),
    event('turn/end', { turn: 9, reason: { kind: 'forked' } }), start,
    ...step(1, request('resume'), event('request/context', route),
      message({ ...usage, reasoningTokens: 5, totalTokens: 25, other: 'NEVER_EXPOSE' })),
    ...step(2, message(usage, 2)), ...step(3, request('series'), message(usage, 3)),
    ...step(4, request('change'), message(usage, 4)), end()];
  const f = fixture(log, { inheritedEventCount: inherited.length, header: { ...header, isSeeded: true } });
  const events = f.source.events;
  Object.defineProperty(f.source, 'events', { get() { assert.fail('prefer data.readEvents'); } });
  f.source.data = { header: f.source.header, inheritedEventCount: inherited.length, seq: log.length,
    async readEvents(from, to) {
      assert.deepEqual([from, to], [inherited.length, log.length]);
      return events.slice(from, to);
    } };
  const signal = new AbortController().signal;
  assert.deepEqual(await f.read({ signal, outcome: 'corrected' }), { inputTokens: 40, outputTokens: 32, cacheReadTokens: 12, cacheWriteTokens: 16 });
  assert.deepEqual(f.options, { projectionMode: 'none', signal });
  assert.equal(f.disposed, 1);
});

test('omitted effort only matches an explicitly authorized null route', async () => {
  const f = fixture([start, ...step(1, request('initial', { reasoningEffort: undefined }), message(usage)), end()]);
  await assert.rejects(f.read(), unavailable);
  assert.deepEqual(await f.read({ target: { ...route, effort: null } }), usage);
  await assert.rejects(f.read({ target: route }), unavailable);
  assert.equal(f.disposed, 2);
});

test('rejects foreign or non-child headers before reading session content; releases every lease', async () => {
  for (const change of [{ id: 'wrong' }, { parentSession: 'wrong' }, { origin: 'side' }, { origin: undefined }]) {
    const f = fixture([], { header: { ...header, ...change } });
    Object.defineProperty(f.source, 'events', { get() { assert.fail('no foreign content read'); } });
    await assert.rejects(f.read(), { code: 'CHILD_SCOPE' });
    assert.equal(f.disposed, 1);
  }
  for (const parentId of [undefined, '', 'child', 'X'.repeat(501)]) {
    await assert.rejects(fixture().read({ parentId }), { code: 'CHILD_SCOPE' });
  }
});

test('rejects live, synthetic, malformed, truncated and inconsistent observations', async () => {
  for (const patch of [
    { source: 'live' }, { source: undefined }, { persistedEventCount: undefined }, { persistedEventCount: 5 }, { cursor: 20 },
    ...[undefined, -1, 0.5, 1, 10].map(inheritedEventCount => ({ inheritedEventCount })),
    { header: { ...header, isSeeded: true } }, { events: {} },
    { data: { readEvents() { assert.fail('invalid data cut'); }, seq: 7, inheritedEventCount: 0, header } },
  ]) {
    const f = fixture(baseline(), patch);
    await assert.rejects(f.read(), unavailable);
    assert.equal(f.disposed, 1);
  }
});

test('multiple activations, trailing activity, misplaced or duplicate messages and missing requests fail closed', async () => {
  for (const log of [
    [...baseline(), ...baseline()], [...baseline(), event('agent/inbox/spliced', {})], baseline().slice(0, -1),
    [start, ...step(1, request(), message(usage)), ...step(2, request('resume'), message(usage, 2)), end()],
    [start, ...step(1, request(), message(usage)), ...step(2, request('initial'), message(usage, 2)), end()],
    [event('session/end-seed', {}), ...baseline()], [start, ...step(1, message(usage)), end()],
    [start, ...step(1, request(), message(usage), message(usage)), end()], [start, ...step(1, request()), end()],
    [start, ...step(1, request(), request('change'), message(usage)), end()],
    [start, ...step(1, request(), message(usage)).slice(0, -1), end()],
    [start, ...step(1, request(), message(usage, 2)), end()], [start, ...step(1, request(), message(usage, 1, { turn: 3 })), end()],
    [start, ...step(1, request(), message(usage)), { ...end(), seq: 99 }], [start, end()],
  ]) {
    const f = fixture(log);
    await assert.rejects(f.read(), unavailable);
    assert.equal(f.disposed, 1);
  }
});

test('checks every header, context and assistant source, including otherwise unmetered requests', async () => {
  for (const wrong of [{ provider: 'wrong' }, { model: 'wrong' }, { reasoningEffort: 'high' }, { effort: 'high' }]) {
    for (const second of [
      [request('change', wrong), message(undefined, 2)], [event('request/context', { ...route, ...wrong }), message(undefined, 2)],
      [message(undefined, 2, { message: { source: { kind: 'model', ...route, ...wrong } } })],
    ]) {
      await assert.rejects(fixture([start, ...step(1, request(), message(usage)), ...step(2, ...second), end()]).read(), unavailable);
    }
  }
  await assert.rejects(fixture([start, ...step(1, request(), message(usage, 1, { message: {} })), end()]).read(), unavailable);
  const malicious = request();
  Object.defineProperty(malicious.data.header.config, 'model', { get() { assert.fail('do not invoke metadata getters'); } });
  await assert.rejects(fixture([start, ...step(1, malicious, message(usage)), end()]).read(), unavailable);
});

test('no meter is unknown, never zero; mixed coverage retains only verified usage as partial', async () => {
  for (const missing of [undefined, null, {}, { inputTokens: 1 }, { ...usage, outputTokens: -1 }, { ...usage, inputTokens: 1.5 },
    { ...usage, cacheReadTokens: NaN }, { ...usage, totalTokens: 12 }, { ...usage, get outputTokens() { assert.fail('getter'); } }]) {
    const log = [start, ...step(1, request(), message(missing))];
    assert.equal(await fixture([...log, end()]).read(), undefined);
    assert.deepEqual(await fixture([...log, ...step(2, message(usage, 2)), end()]).read(), { ...usage, partial: true });
  }
  const large = { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 0 };
  await assert.rejects(fixture([start, ...step(1, request(), message(large)), ...step(2, message(usage, 2)), end()]).read(), unavailable);
});

test('failed attempts account for only the last usage snapshot; no double count of successful streams', async () => {
  const retry = [start, ...step(1, request(), attempt(), attempt({ inputTokens: 2, outputTokens: 1 }, usage),
    message(usage, 1, { stream: attempt(usage).data.stream })), end()];
  assert.deepEqual(await fixture(retry).read(), { inputTokens: 20, outputTokens: 16, cacheReadTokens: 6, cacheWriteTokens: 8, partial: true });
  const failed = fixture([start, ...step(1, request(), attempt()), end('error')]);
  assert.equal(await failed.read({ outcome: 'environment' }), undefined);
  await assert.rejects(failed.read({ outcome: 'insufficient' }), unavailable);
});

test('non-normal terminals and interrupted messages cannot become ability feedback', async () => {
  for (const reason of ['error', 'aborted', 'blocked', 'max-tokens', 'interrupted', 'forked', 'unknown']) {
    const f = fixture([...baseline().slice(0, -1), end(reason)]);
    for (const outcome of ['first_pass', 'corrected', 'partial', 'insufficient']) await assert.rejects(f.read({ outcome }), unavailable);
  }
  const f = fixture([start, ...step(1, request(), message(usage, 1, { interrupted: true })), end('aborted')]);
  assert.deepEqual(await f.read({ outcome: 'cancelled' }), { ...usage, partial: true });
  await assert.rejects(fixture([start, ...step(1, request(), message(usage, 1, { interrupted: true })), end()]).read(), unavailable);
});

test('cancellation during an observation releases the lease without returning usage', async () => {
  const controller = new AbortController();
  const f = fixture();
  await assert.rejects(f.read({ signal: controller.signal, observeSession: async () => { controller.abort(); return f.source; } }), { name: 'AbortError' });
  assert.equal(f.disposed, 1);
});

test('late target mutation cannot rebind the requested route during observation', async () => {
  const f = fixture(), proposed = { ...target, effort: 'high' };
  await assert.rejects(f.read({ target: proposed, observeSession: async () => { proposed.effort = 'low'; return f.source; } }), unavailable);
  assert.equal(f.disposed, 1);
  await assert.rejects(f.read({ target: { ...target, enabled: false } }), unavailable);
});
