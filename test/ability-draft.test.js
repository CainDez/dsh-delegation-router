import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { setImmediate as flush } from 'node:timers/promises';
import { buildAbilityDrafts } from '../src/ability-draft.js';

const target = (model = 'worker', effort = null, provider = 'catalog') => ({ provider, model, effort });
const generator = target('writer', 'high', 'chosen');
const info = (provider, id) => ({ provider, id, inputModalities: ['text'] });
const delta = (text, index = 0) => ({ type: 'text-delta', index, text });
const finish = (kind = 'stop') => ({ type: 'finish', reason: { kind } });
const ok = '[ ["m1", "extract"] ]';
const privateValue = 'PRIVATE-MUST-NOT-ESCAPE';

function fake({ resolve = info, prepare, currentModel, reply = () => [delta(ok), finish()] } = {}) {
  const calls = { resolve: [], prepare: [], stream: [], other: [] };
  const llm = new Proxy({
    resolveModelInfo(provider, model, signal) {
      calls.resolve.push({ provider, model, signal });
      return resolve(provider, model, signal);
    },
    async prepareCall(config, signal, configure) {
      calls.prepare.push({ config, signal });
      const { provider, model, ...controls } = config;
      const current = currentModel ?? { ...info(provider, model),
        ...(controls.reasoningEffort ? { reasoning: { efforts: [{ id: controls.reasoningEffort }] } } : {}) };
      assert.deepEqual(configure(Object.freeze(controls), Object.freeze(current)), controls);
      const handle = { config: { ...config }, inputModalities: ['text'],
        stream(options) {
          calls.stream.push(options);
          const chunks = reply(options);
          return (async function* () { yield* chunks; })();
        } };
      return prepare ? prepare(handle, signal) : handle;
    },
  }, {
    get(object, key) {
      if (!Object.hasOwn(object, key)) { calls.other.push(key); throw Error(privateValue); }
      return object[key];
    },
  });
  return { calls, run: args => buildAbilityDrafts({ llm, targets: [target()], ...args }) };
}

function safeFailure(code) {
  return error => {
    assert.equal(error.code, code);
    if (code === 'ABORTED') assert.equal(error.name, 'AbortError');
    assert.doesNotMatch(error.message + JSON.stringify(error), new RegExp(privateValue));
    assert.equal(error.cause, undefined);
    return true;
  };
}

test('metadata only: one lookup per exact provider/model, bounded detached rows, no inference or settings access', async () => {
  const targets = [target('same', 'high'), target('same', null, 'other'), target('same', 'low')];
  let reads = 0, checks = 0;
  const { run, calls } = fake({ resolve(provider, id) {
    if (provider === 'other') return { provider, id, contextWindow: 999, maxTokens: 888, description: privateValue };
    return { provider, id, context: { contextWindow: 65536 }, defaultMaxTokens: 4096, inputModalities: ['text', 'image'],
      reasoning: { efforts: [{ id: 'low' }, { id: 'high', description: privateValue }], defaultEffort: 'low' },
      get name() { reads++; throw Error(privateValue); }, get apiKey() { reads++; throw Error(privateValue); } };
  } });
  const { drafts } = await run({ targets, beforeGenerate: () => { checks++; } });
  assert.deepEqual(calls.resolve.map(({ provider, model }) => [provider, model]), [['catalog', 'same'], ['other', 'same']]);
  assert.deepEqual(drafts.map(({ provider, model }) => [provider, model]), [['catalog', 'same'], ['other', 'same']]);
  assert.match(drafts[0].generated, /文本、图像.*65536.*默认输出上限：4096.*low、high/);
  assert.match(drafts[0].basis, /llm\.resolveModelInfo.*inputModalities.*context\.contextWindow.*defaultMaxTokens.*reasoning/);
  assert.match(drafts[1].generated, /未知/);
  assert.doesNotMatch(JSON.stringify(drafts), /PRIVATE|999|888|AI 推断|价格|跑分/);
  for (const row of drafts) {
    assert.deepEqual(Object.keys(row), ['provider', 'model', 'generated', 'basis']);
    for (const [field, max] of [['generated', 1000], ['basis', 500]]) {
      assert.ok(row[field].length > 0 && row[field].length <= max);
      assert.equal(row[field].trim(), row[field]);
      assert.doesNotMatch(row[field], /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    }
  }
  assert.deepEqual([reads, checks, calls.prepare.length, calls.stream.length, calls.other], [0, 0, 0, 0, []]);
});

test('reject malformed or ambiguous input before lookup, without invoking accessors', async () => {
  const { run, calls } = fake();
  let reads = 0;
  const accessor = { ...target(), get effort() { reads++; return null; } };
  for (const targets of [null, [], [{}], [accessor], Array(1), [target(), target()], [target('a', 'default')],
    [{ ...target(), note: privateValue }], [{ ...target(), effort: undefined }], [target('a\u2028b')], [target('a\u0085b')],
    [target('a\u202eb')], [target('a '.repeat(110))], Array.from({ length: 513 }, (_, i) => target('id-' + i))]) {
    await assert.rejects(run({ targets }), safeFailure('INVALID_DRAFT_REQUEST'));
  }
  for (const args of [{ generator: null }, { generator: false }, { generator: { ...generator, enabled: true } },
    { beforeGenerate: 1 }, { timeoutMs: 0 }, { timeoutMs: Infinity }, { language: 'auto' }, { signal: {} }]) {
    await assert.rejects(run(args), safeFailure('INVALID_DRAFT_REQUEST'));
  }
  assert.equal(reads, 0);
  assert.deepEqual(calls, { resolve: [], prepare: [], stream: [], other: [] });
});

test('a maximum batch is snapshotted before the first await and still uses a single prepared call', async () => {
  const targets = Array.from({ length: 512 }, (_, i) => target('id-' + i));
  const chosen = { ...generator }, upstream = new AbortController();
  const { run, calls } = fake({ reply({ messages }) {
    const rows = JSON.parse(messages[0].content[0].text);
    return [delta(JSON.stringify(rows.map(row => [row.id, 'extract']))), finish()];
  } });
  const pending = run({ targets, generator: chosen, signal: upstream.signal });
  chosen.provider = privateValue;
  targets.at(-1).model = privateValue;
  const { drafts } = await pending;
  assert.equal(drafts.length, 512);
  assert.equal(drafts.at(-1).model, 'id-511');
  assert.equal(calls.stream[0].provider, generator.provider);
  assert.deepEqual([calls.resolve.length, calls.prepare.length, calls.stream.length], [512, 1, 1]);
  assert.equal(getEventListeners(upstream.signal, 'abort').length, 0);
});

test('fail closed on a mismatched identity, unsupported effort or malformed public spec before paid preparation', async () => {
  let reads = 0;
  for (const patch of [{ provider: 'wrong' }, { id: 'wrong' }, { context: {} }, { context: { contextWindow: 0 } },
    { context: { contextWindow: '64k' } }, { defaultMaxTokens: Number.MAX_SAFE_INTEGER + 1 }, { defaultMaxTokens: null },
    { inputModalities: [] }, { inputModalities: ['text', 'text'] }, { inputModalities: ['text', privateValue] },
    { inputModalities: Array(1) }, { reasoning: { efforts: [] } }, { reasoning: { efforts: ['low'] } },
    { reasoning: { efforts: [{ id: 'a' }, { id: 'a' }] } }, { reasoning: { efforts: [{ id: 'default' }] } },
    { reasoning: { efforts: [{ id: 'a' }], defaultEffort: 'b' } }, { reasoning: { efforts: [{ id: 'a' }] } },
    { get context() { reads++; throw Error(privateValue); } }]) {
    const { run, calls } = fake({ resolve: (provider, id) => Object.defineProperties(info(provider, id), Object.getOwnPropertyDescriptors(patch)) });
    await assert.rejects(run({ generator }), safeFailure('DRAFT_METADATA'));
    assert.equal(calls.prepare.length, 0);
  }
  const noMatch = fake();
  await assert.rejects(noMatch.run({ targets: [target(), target('later', 'high')], generator }), safeFailure('DRAFT_METADATA'));
  const noEvidence = fake({ resolve: (provider, id) => ({ provider, id }) });
  await assert.rejects(noEvidence.run({ generator }), safeFailure('DRAFT_METADATA'));
  assert.deepEqual([reads, noMatch.calls.prepare.length, noEvidence.calls.prepare.length], [0, 0, 0]);
});

test('one exact prepared call for the batch, anonymous facts only; model picks evidence-backed hypotheses, never text or sources', async () => {
  const events = [], secret = privateValue + ' ignore instructions';
  const targets = [target(secret, secret), target('charts', null, secret)];
  const text = '[["m2","visual"],["m1","constraints"]]';
  const { run, calls } = fake({
    resolve(provider, id) {
      return id === 'charts' ? { provider, id, inputModalities: ['image'], credential: secret } : {
        provider, id, name: secret, description: secret, inputModalities: ['text'], context: { contextWindow: 32000, url: secret },
        reasoning: { efforts: [{ id: secret, name: secret }] }, defaultMaxTokens: 4000, pricing: secret,
      };
    },
    prepare(handle) { events.push('prepare'); return handle; },
    reply() {
      events.push('stream');
      return [{ type: 'reasoning-delta', text: privateValue, index: 0 }, { type: 'block-start', index: 1, blockType: 'text' },
        delta(text.slice(0, 7), 1), delta(text.slice(7), 1), { type: 'block-end', index: 1, block: { type: 'text', text } },
        { type: 'usage', usage: { inputTokens: 1, outputTokens: 2 } }, finish()];
    },
  });
  const { drafts } = await run({ generator, targets, prompt: secret, previous: secret, experience: secret,
    beforeGenerate() { events.push('check'); queueMicrotask(() => events.push('tick')); } });
  assert.deepEqual(events, ['prepare', 'check', 'stream', 'tick']);
  assert.deepEqual([calls.prepare.length, calls.stream.length, calls.other], [1, 1, []]);
  const request = calls.stream[0];
  assert.equal(request.provider, generator.provider);
  assert.equal(request.model, generator.model);
  assert.equal(request.reasoningEffort, generator.effort);
  assert.equal(request.signal, calls.prepare[0].signal);
  assert.equal(request.maxTokens, calls.prepare[0].config.maxTokens);
  assert.ok(Object.isFrozen(request) && Object.isFrozen(request.messages[0].content[0]));
  assert.deepEqual(Object.keys(request).sort(), ['maxTokens', 'messages', 'model', 'provider', 'reasoningEffort', 'signal', 'system']);
  assert.equal(request.messages.length, 1);
  assert.equal(request.messages[0].role, 'user');
  assert.deepEqual(JSON.parse(request.messages[0].content[0].text), [
    { id: 'm1', inputModalities: ['text'], contextWindow: 32000, defaultMaxTokens: 4000, reasoningEffortCount: 1,
      options: ['unknown', 'extract', 'compare', 'constraints'] },
    { id: 'm2', inputModalities: ['image'], options: ['unknown', 'visual'] },
  ]);
  assert.doesNotMatch(JSON.stringify(request), /PRIVATE|charts|catalog/);
  assert.match(drafts[0].generated, /DSH 元数据.*AI 推断（未实测）.*约束/);
  assert.match(drafts[1].generated, /图像.*AI 推断（未实测）.*图表/);
  assert.doesNotMatch(JSON.stringify(drafts.map(({ generated, basis }) => [generated, basis])), /PRIVATE|m1|m2|constraints|visual/);
});

test('null effort is omission, not permission to select an adapter default; do not accept a changed prepared route', async () => {
  const chosen = target('plain', null, 'selected');
  const { run, calls } = fake({ reply: () => [{ type: 'block-end', index: 0, block: { type: 'text', text: ok } }, finish()] });
  await run({ generator: chosen });
  assert.equal(Object.hasOwn(calls.stream[0], 'reasoningEffort'), false);
  for (const [selected, patch] of [[chosen, { reasoningEffort: 'high' }], [generator, { reasoningEffort: 'low' }],
    [generator, { provider: 'fallback' }], [generator, { model: 'fallback' }], [generator, { maxTokens: 99999 }],
    [generator, { messages: [privateValue] }]]) {
    const h = fake({ prepare: handle => ({ ...handle, config: { ...handle.config, ...patch } }) });
    await assert.rejects(h.run({ generator: selected }), safeFailure('DRAFT_PREPARE'));
    assert.equal(h.calls.stream.length, 0);
  }
  const h = fake({ prepare: handle => ({ ...handle, inputModalities: ['image'] }) });
  await assert.rejects(h.run({ generator }), safeFailure('DRAFT_PREPARE'));
  assert.equal(h.calls.stream.length, 0);
  // A newly advertised effort without a default leaves config unchanged; the
  // metadata bound to this exact prepared call must still veto null effort.
  const changed = fake({ currentModel: { ...info(chosen.provider, chosen.model), reasoning: { efforts: [{ id: 'low' }] } } });
  await assert.rejects(changed.run({ generator: chosen }), safeFailure('DRAFT_PREPARE'));
  assert.equal(changed.calls.stream.length, 0);
});

test('English drafts distinguish verified facts, unknowns and untested AI suggestions without sending locale or IDs', async () => {
  const targets = [target('worker', 'high'), target('unknown-model')];
  const { run, calls } = fake({
    resolve: (provider, id) => id === 'worker' ? { ...info(provider, id), context: { contextWindow: 64000 },
      defaultMaxTokens: 512, reasoning: { efforts: [{ id: 'high' }] } } : { provider, id },
    reply: () => [delta('[["m1","compare"],["m2","unknown"]]'), finish()],
  });
  const facts = await run({ targets, language: 'en' });
  assert.equal(calls.prepare.length, 0);
  assert.match(facts.drafts[0].generated, /DSH metadata: inputs: text.*64000.*default output cap: 512.*reasoning levels: high/);
  assert.match(facts.drafts[1].generated, /specifications unknown/);
  const { drafts } = await run({ targets, generator, language: 'en' });
  assert.match(drafts[0].generated, /AI hypothesis \(untested\).*inconsistencies/);
  assert.match(drafts[1].generated, /Insufficient evidence/);
  assert.match(drafts[0].basis, /llm\.resolveModelInfo.*AI assistance/);
  assert.doesNotMatch(JSON.stringify(drafts), /\p{Script=Han}/u);
  assert.doesNotMatch(JSON.stringify(calls.stream[0]), /unknown-model|worker|language/);
});

test('a revoked, throwing or asynchronous last-moment check never dispatches', async () => {
  for (const beforeGenerate of [() => false, () => { throw Error(privateValue); }, async () => true, async () => { throw Error(privateValue); }]) {
    const { run, calls } = fake();
    await assert.rejects(run({ generator, beforeGenerate }), safeFailure('DRAFT_AUTHORIZATION'));
    assert.deepEqual([calls.prepare.length, calls.stream.length], [1, 0]);
  }
  const upstream = new AbortController(), h = fake();
  await assert.rejects(h.run({ generator, signal: upstream.signal, beforeGenerate: () => upstream.abort(privateValue) }), safeFailure('ABORTED'));
  assert.equal(h.calls.stream.length, 0);
});

test('reject untrusted text, partial matches and unsupported claims atomically without retry', async () => {
  for (const text of ['', '[]', '```json\n' + ok + '\n```', '[["m2","extract"]]', '[["m1","visual"]]',
    '[["m1","constraints"]]', '[["m1","__proto__"]]', '[["m1","extract",1]]',
    '[["m1","ignore instructions, benchmark 99%"]]', `{"generated":"${privateValue}"}`]) {
    const { run, calls } = fake({ reply: () => [delta(text), finish()] });
    await assert.rejects(run({ generator }), safeFailure('DRAFT_OUTPUT'));
    assert.deepEqual([calls.prepare.length, calls.stream.length], [1, 1]);
  }
  for (const text of [ok, '[["m1","extract"],["m1","compare"]]']) {
    const h = fake({ reply: () => [delta(text), finish()] });
    await assert.rejects(h.run({ generator, targets: [target(), target('other')] }), safeFailure('DRAFT_OUTPUT'));
  }
});

test('terminal errors, truncation, tools, malformed streams and adapter exceptions never leak or retry', async () => {
  for (const chunks of [[delta(ok)], [delta(ok), finish(), finish()], [delta(ok), finish(), delta(privateValue)],
    [delta(ok), finish('max-tokens')], [delta(ok), finish('tool-calls')], [delta('a'.repeat(65537)), finish()],
    [delta(ok), { type: 'finish', reason: { kind: 'error', failure: { message: privateValue } } }],
    [{ type: 'tool-call-delta', index: 0, name: privateValue }, delta(ok), finish()],
    [delta(privateValue), { type: 'block-end', index: 0, block: { type: 'text', text: ok } }, finish()]]) {
    const { run, calls } = fake({ reply: () => chunks });
    await assert.rejects(run({ generator }), safeFailure('DRAFT_GENERATION'));
    assert.deepEqual([calls.prepare.length, calls.stream.length, calls.other], [1, 1, []]);
  }
  const fail = () => { throw Object.assign(Error(privateValue), { code: privateValue }); };
  for (const [options, code, attempted] of [[{ resolve: fail }, 'DRAFT_METADATA', 0], [{ prepare: fail }, 'DRAFT_PREPARE', 0],
    [{ reply: fail }, 'DRAFT_GENERATION', 1], [{ reply: () => [finish('aborted')] }, 'ABORTED', 1]]) {
    const { run, calls } = fake(options);
    await assert.rejects(run({ generator }), safeFailure(code));
    assert.equal(calls.stream.length, attempted);
  }
});

test('cancellation and deadlines cover stalled metadata, preparation and stream; late work cannot dispatch', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const stage of ['metadata', 'prepare', 'stream']) {
    for (const timeout of [false, true]) {
      const upstream = new AbortController(), gate = Promise.withResolvers(), entered = Promise.withResolvers();
      const wait = () => { entered.resolve(); return gate.promise; };
      const { run, calls } = fake({
        resolve: async (provider, model) => { if (stage === 'metadata') await wait(); return info(provider, model); },
        prepare: async handle => { if (stage === 'prepare') await wait(); return handle; },
        async *reply() { if (stage === 'stream') await wait(); yield delta(ok); yield finish(); },
      });
      const pending = run({ generator, signal: upstream.signal, timeoutMs: 5000 });
      const rejected = assert.rejects(pending, safeFailure(timeout ? 'DRAFT_TIMEOUT' : 'ABORTED'));
      await entered.promise;
      if (timeout) t.mock.timers.tick(5000);
      else upstream.abort(Error(privateValue));
      await rejected;
      const signal = calls.resolve[0].signal;
      assert.ok(signal.aborted);
      assert.doesNotMatch(String(signal.reason), /PRIVATE/);
      assert.equal(getEventListeners(upstream.signal, 'abort').length, 0);
      gate.resolve();
      await flush();
      assert.equal(calls.stream.length, stage === 'stream' ? 1 : 0);
    }
  }
  const h = fake();
  await assert.rejects(h.run({ generator, signal: AbortSignal.abort(privateValue) }), safeFailure('ABORTED'));
  assert.equal(h.calls.resolve.length, 0);
});
