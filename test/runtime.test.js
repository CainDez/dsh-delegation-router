import test from 'node:test';
import assert from 'node:assert/strict';
import { digest, normalizeRequest } from '../src/runtime.js';
import { LiveRouter } from '../src/live-router.js';
import { normalizePolicy } from '../src/config.js';
import { MemoryJournal } from './memory-journal.js';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function deepFreeze(value) { if (value && typeof value === 'object') { for (const child of Object.values(value)) deepFreeze(child); Object.freeze(value); } return value; }
const makeParent = () => deepFreeze({ id: 'root-session', provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'parent-effort', session: { header: { origin: 'root' }, agentOptions: { provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'parent-effort' } } });
const task = { prompt: 'Implement bounded child work', description: 'child work' };
const metadata = { inputModalities: ['text', 'image'], context: { contextWindow: 100000 }, reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'low' } };
const target = (suffix, effort = 'low') => ({ provider: 'provider-' + suffix, model: 'model-' + suffix, effort });
const routeId = ({provider, model, effort}) => 'route:' + digest([provider, model, effort]);
const config = ({ targets = [target('a'), target('b')], ...extra } = {}) => normalizePolicy({
  enabled: true, pool: { targets, preference: 'balanced' }, capabilities: [], ...extra,
});
const auth = ids => ids.map(id => ({ provider: 'provider-' + id, model: 'model-' + id }));
function fixture(overrides = {}) {
  const calls = [], parent = makeParent(), journal = overrides.journal ?? new MemoryJournal();
  const { config: configExtra, ...dependencies } = overrides;
  const policy = config(configExtra);
  const router = new LiveRouter({
    readConfig: () => ({ policy }), createJournal: () => journal,
    resolveModel: async () => structuredClone(metadata), readAuthorization: () => auth(['a', 'b']),
    preflight: async () => {}, invokeNative: async args => { calls.push(args); return { kind: 'activation', childId: 'child-' + calls.length }; },
    estimateContext: () => 100,
    ...dependencies,
  });
  if (policy.enabled) router.ensure();
  const request = extra => ({ ...task, target: target('a'), policy_revision: digest(policy), ...extra });
  return { router, calls, parent, journal, request };
}
const exec = (callId, signal) => ({ callId, signal });

test('pool call binds exact effort and revision, preflights only its target and preserves audit identity', async () => {
  const selected = target('b', 'high'), selectedId = routeId(selected), lookedUp = [], preflighted = [];
  const f = fixture({
    config: { targets: [target('a'), { ...selected, note: 'Private pool note' }] },
    resolveModel: async (p, m) => { lookedUp.push([p, m]); return metadata; },
    preflight: async options => { preflighted.push(options); },
  });
  const input = f.request({ target: selected });
  const value = await f.router.run(f.parent, input, exec('pool'));
  assert.deepEqual([value.selected, value.candidateId, value.routingReason], [selected, selectedId, 'explicit-model']);
  assert.deepEqual(lookedUp, [['provider-b', 'model-b']]);
  assert.deepEqual(preflighted, [{ provider: 'provider-b', model: 'model-b', reasoningEffort: 'high' }]);
  assert.deepEqual(f.calls, [{ ...task, provider: 'provider-b', model: 'model-b', reasoning_effort: 'high' }]);
  assert.equal(await f.router.run(f.parent, input, exec('pool')), value);
  for (const change of [{ target: target('a') }, { policy_revision: 'another-revision' }]) {
    assert.throws(() => f.router.run(f.parent, { ...input, ...change }, exec('pool')), { code: 'CALL_ID_REUSE' });
  }
  f.router.settle(f.parent.id, value.childId);
  const records = f.journal.load();
  assert.deepEqual(records.map(r => [r.status, r.policyRevision, r.candidateId]),
    ['intent', 'accepted', 'settled'].map(status => [status, input.policy_revision, selectedId]));
  assert.doesNotMatch(JSON.stringify(records), /Private pool note|Implement bounded|roleId|level/);
});

test('historical role audit rows remain readable, immutable and internally consistent', async () => {
  const selected = target('b', 'high'), selectedId = routeId(selected);
  const base = { decisionId: 'historical', parentId: 'root-session', policyRevision: 'old', kind: 'subagent',
    modelId: JSON.stringify([selected.provider, selected.model]), candidateId: selectedId, ...selected, roleId: 'debug', level: 2 };
  const records = [{ ...base, status: 'intent', time: 1 }, { ...base, status: 'accepted', time: 2, childId: 'old-child' },
    { ...base, status: 'settled', time: 3, childId: 'old-child' }];
  const journal = new MemoryJournal(); journal.records = structuredClone(records);
  const recovered = fixture({ journal });
  const [card] = await recovered.router.decisions(recovered.parent);
  assert.deepEqual([card.roleId, card.level, card.candidateId, card.routingReason, card.settled], ['debug', 2, selectedId, 'role-level', true]);
  assert.deepEqual(journal.load(), records); assert.deepEqual(recovered.calls, []);
  for (const [change, code] of [[{ level: 1 }, 'AUDIT_CORRUPT'], [{ roleId: 'new' }, 'AUDIT_CORRUPT'], [{ level: 9 }, 'AUDIT_FORMAT_UNSUPPORTED'],
    [{ roleId: undefined }, 'AUDIT_FORMAT_UNSUPPORTED'], [{ entry: 'subagent', routingReason: 'default-candidate' }, 'AUDIT_FORMAT_UNSUPPORTED']]) {
    const bad = new MemoryJournal(); bad.records = [records[0], { ...records[1], ...change }];
    assert.throws(() => fixture({ journal: bad }), { code });
  }
});

test('missing or legacy selectors, stale revisions and unauthorized targets fail before metadata lookup', async () => {
  let lookups = 0;
  const f = fixture({ readAuthorization: () => auth(['a']), resolveModel: async () => { lookups++; return metadata; } });
  const input = f.request({ target: target('b') }), { target: selected, policy_revision } = input;
  for (const bad of [task, { ...task, target: selected }, { ...task, policy_revision }, { ...input, policy_revision: ' ' },
    { ...task, role_id: 'debug', level: 2, policy_revision }, { ...input, role_id: 'debug', level: 2 }, { ...input, candidate_id: 'a' }]) {
    assert.throws(() => normalizeRequest(bad), { code: 'INVALID_REQUEST' });
  }
  await assert.rejects(f.router.run(f.parent, input, exec('denied')), { code: 'NO_ROUTE' });
  await assert.rejects(f.router.run(f.parent, { ...input, policy_revision: 'stale' }, exec('old')), { code: 'STALE_POLICY' });
  assert.equal(lookups, 0);
  assert.deepEqual(f.calls, []); assert.deepEqual(f.journal.load(), []);
});

test('changed pool terms invalidate old instructions; revocation before start still wins', async () => {
  let policy = config(), allowed = true;
  const f = fixture({ readConfig: () => ({ policy }), readAuthorization: () => auth(allowed ? ['a', 'b'] : ['a']),
    preflight: async () => { allowed = false; } });
  const input = f.request({ target: target('b') });
  policy = config({ pool: { targets: [target('a'), target('b')], preference: 'quality' } });
  await assert.rejects(f.router.run(f.parent, input, exec('old')), { code: 'STALE_POLICY' });
  await assert.rejects(f.router.run(f.parent, { ...input, policy_revision: f.router.snapshot().revision }, exec('new')), { code: 'STALE_AUTHORIZATION' });
  policy = config({ targets: [target('a')] }); allowed = true;
  await assert.rejects(f.router.run(f.parent, { ...input, policy_revision: f.router.snapshot().revision }, exec('absent')), { code: 'NO_ROUTE' });
  assert.deepEqual(f.journal.load(), []); assert.deepEqual(f.calls, []);
});

test('runtime only selects child options and preserves a deeply frozen parent Agent', async () => {
  const f = fixture(), before = structuredClone(f.parent);
  const result = await f.router.run(f.parent, f.request({ target: target('b') }), exec('first'));
  assert.equal(result.childId, 'child-1');
  assert.deepEqual(result.selected, { provider: 'provider-b', model: 'model-b', effort: 'low' });
  assert.deepEqual(f.calls[0], { prompt: 'Implement bounded child work', description: 'child work', provider: 'provider-b', model: 'model-b', reasoning_effort: 'low' });
  assert.deepEqual(f.parent, before);
  assert.deepEqual(f.journal.load().map(record => record.status), ['intent', 'accepted']);
  assert.ok(f.journal.load().every(record => !Object.hasOwn(record, 'prompt') && !Object.hasOwn(record, 'description')));
});

test('concurrent starts reserve model capacity before native publication', async () => {
  const entered = deferred(), release = deferred(); let starts = 0;
  const f = fixture({ config: { limits: { maxActivePerModel: 1 } }, invokeNative: async () => { starts++; entered.resolve(); await release.promise; return { kind: 'activation', childId: 'only-child' }; } });
  const first = f.router.run(f.parent, f.request(), exec('one'));
  await entered.promise;
  await assert.rejects(f.router.run(f.parent, f.request(), exec('two')), { code: 'MODEL_CAPACITY' });
  release.resolve(); await first;
  assert.equal(starts, 1);
  f.router.settle(f.parent.id, 'only-child');
  await f.router.run(f.parent, f.request(), exec('three'));
  assert.equal(starts, 2);
});

test('a pending start on one model does not block another model or lose settlement', async () => {
  const entered = deferred(), release = deferred();
  const f = fixture({ config: { limits: { maxActivePerModel: 1 } }, invokeNative: async ({ model }) => {
    if (model === 'model-a') { entered.resolve(); await release.promise; }
    return { kind: 'activation', childId: 'child-' + model };
  } });
  const first = f.router.run(f.parent, f.request({ target: target('a') }), exec('one'));
  await entered.promise;
  const second = await f.router.run(f.parent, f.request({ target: target('b') }), exec('two'));
  assert.equal(second.childId, 'child-model-b');
  f.router.settle(f.parent.id, second.childId);
  assert.equal(f.router.pending(), true);
  release.resolve(); f.router.settle(f.parent.id, (await first).childId);
  assert.equal(f.router.pending(), false);
  assert.equal(f.router.runtime.ledger.state(f.parent.id).active.size, 0);
});

test('settled history does not impose a cumulative creation quota or permit replay', async () => {
  const f = fixture({ config: { limits: { maxActivePerModel: 1 } } });
  for (let i = 0; i < 65; i++) {
    const result = await f.router.run(f.parent, f.request(), exec('call-' + i));
    f.router.settle(f.parent.id, result.childId);
  }
  assert.equal((await f.router.run(f.parent, f.request(), exec('call-0'))).childId, 'child-1');
  assert.equal(f.calls.length, 65);
  assert.equal(f.journal.load().filter(record => record.status === 'settled').length, 65);
});

test('host authorization is intersected with configured routes', async () => {
  const f = fixture({ readAuthorization: () => auth(['b']) });
  await assert.rejects(f.router.run(f.parent, f.request({ target: target('a') }), exec('denied-explicit')), { code: 'NO_ROUTE' });
  const result = await f.router.run(f.parent, f.request({ target: target('b') }), exec('one'));
  assert.equal(result.selected.model, 'model-b');
  const denied = fixture({ readAuthorization: () => [] });
  await assert.rejects(denied.router.run(denied.parent, denied.request(), exec('one')), { code: 'NO_ROUTE' });
  assert.equal(denied.calls.length, 0);
});

test('revocation during asynchronous preflight cannot publish the previously selected route', async () => {
  let allowed = auth(['a', 'b']);
  const f = fixture({ readAuthorization: () => allowed, preflight: async () => { allowed = auth(['b']); } });
  await assert.rejects(f.router.run(f.parent, f.request({ target: target('a') }), exec('revoked')), { code: 'STALE_AUTHORIZATION' });
  assert.equal(f.calls.length, 0);
});

test('missing authoritative authorization after metadata resolution fails closed', async () => {
  let reads = 0;
  const f = fixture({ readAuthorization: () => ++reads === 1 ? auth(['a']) : undefined });
  await assert.rejects(f.router.run(f.parent, f.request(), exec('missing-auth')));
  assert.equal(f.calls.length, 0);
});

test('metadata absence, unknown modality and unsupported reasoning all fail closed', async () => {
  for (const info of [undefined, { ...metadata, inputModalities: undefined }, { ...metadata, reasoning: { efforts: ['unconfigured'], defaultEffort: 'low' } }]) {
    const f = fixture({ resolveModel: async () => info });
    await assert.rejects(f.router.run(f.parent, f.request(), exec('one')), { code: 'NO_ROUTE' });
    assert.equal(f.calls.length, 0);
  }
});

test('resolver ignoring cancellation is bounded by metadata timeout', { timeout: 1000 }, async () => {
  const keepAlive = setTimeout(() => {}, 500);
  try {
    const f = fixture({ config: { limits: { metadataTimeoutMs: 10 } }, resolveModel: () => new Promise(() => {}) });
    await assert.rejects(f.router.run(f.parent, f.request(), exec('timeout')), { code: 'METADATA_TIMEOUT' });
    assert.equal(f.calls.length, 0);
  } finally { clearTimeout(keepAlive); }
});

test('preflight rejection or cancellation never invokes native creation or consumes quota', async () => {
  const f = fixture({ preflight: async () => { throw Object.assign(new Error('Unavailable adapter'), { code: 'PREFLIGHT' }); } });
  await assert.rejects(f.router.run(f.parent, f.request(), exec('preflight')), { code: 'PREFLIGHT' });
  assert.equal(f.calls.length, 0); assert.deepEqual(f.journal.load(), []);
  const abort = new AbortController(), entered = deferred();
  const cancelled = fixture({ preflight: async (_, signal) => { entered.resolve(); await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { code: 'CANCELLED' })), { once: true })); } });
  const running = cancelled.router.run(cancelled.parent, cancelled.request(), exec('cancel', abort.signal));
  await entered.promise; abort.abort();
  await assert.rejects(running, { code: 'CANCELLED' });
  assert.equal(cancelled.calls.length, 0);
});

test('preflight ignoring its signal is still bounded on timeout and parent cancellation', { timeout: 1000 }, async () => {
  const timed = fixture({ config: { limits: { metadataTimeoutMs: 10 } }, preflight: () => new Promise(() => {}) });
  await assert.rejects(timed.router.run(timed.parent, timed.request(), exec('preflight-timeout')), { code: 'METADATA_TIMEOUT' });
  assert.equal(timed.calls.length, 0);
  const entered = deferred(), controller = new AbortController();
  const cancelled = fixture({ preflight: () => { entered.resolve(); return new Promise(() => {}); } });
  const work = cancelled.router.run(cancelled.parent, cancelled.request(), exec('ignored-abort', controller.signal));
  await entered.promise; controller.abort();
  await assert.rejects(work, { code: 'CANCELLED' });
  assert.equal(cancelled.calls.length, 0);
});

test('native failure with uncertain effects pauses parent and never retries the same call', async () => {
  let starts = 0;
  const f = fixture({ invokeNative: async () => { starts++; throw Object.assign(new Error('Response lost'), { code: 'TRANSPORT' }); } });
  const one = f.router.run(f.parent, f.request(), exec('one'));
  const replay = f.router.run(f.parent, f.request(), exec('one'));
  assert.equal(one, replay);
  await assert.rejects(one, { code: 'TRANSPORT' });
  await assert.rejects(replay, { code: 'TRANSPORT' });
  await assert.rejects(f.router.run(f.parent, f.request(), exec('two')), { code: 'RECOVERY_REQUIRED' });
  assert.equal(starts, 1);
  assert.deepEqual(f.journal.load().map(r => r.status), ['intent', 'unknown']);
  assert.throws(() => f.router.run(f.parent, f.request({ prompt: 'different' }), exec('one')), { code: 'CALL_ID_REUSE' });
});

test('ambiguous native return is unknown; definitely-not-started rejection frees the reservation', async () => {
  const f = fixture({ invokeNative: async () => ({ data: 'no authoritative child id' }) });
  await assert.rejects(f.router.run(f.parent, f.request(), exec('one')), { code: 'START_UNKNOWN' });
  await assert.rejects(f.router.run(f.parent, f.request(), exec('two')), { code: 'RECOVERY_REQUIRED' });
  let first = true;
  const known = fixture({ config: { limits: { maxActivePerModel: 1 } }, invokeNative: async () => { if (first) { first = false; throw Object.assign(new Error('Denied'), { definitelyNotStarted: true }); } return { kind: 'activation', childId: 'child' }; } });
  await assert.rejects(known.router.run(known.parent, known.request(), exec('one')));
  await known.router.run(known.parent, known.request(), exec('two'));
  assert.deepEqual(known.journal.load().map(r => r.status), ['intent', 'rejected', 'intent', 'accepted']);
});

test('terminal lifecycle event arriving before creation receipt is reconciled without a leaked slot', async () => {
  let router;
  const f = fixture({ config: { limits: { maxActivePerModel: 1 } }, invokeNative: async () => { router.settle('root-session', 'fast-child'); return { kind: 'activation', childId: 'fast-child' }; } });
  router = f.router;
  await router.run(f.parent, f.request(), exec('one'));
  assert.deepEqual(f.journal.load().map(r => r.status), ['intent', 'accepted', 'settled']);
  await router.run(f.parent, f.request(), exec('two'));
  assert.equal(router.runtime.ledger.state(f.parent.id).active.size, 0);
});

test('audit write failure before intent publication never invokes native creation', async () => {
  const journal = new MemoryJournal(); journal.append = () => { throw Object.assign(new Error('disk full'), { code: 'AUDIT_IO' }); };
  const f = fixture({ journal });
  await assert.rejects(f.router.run(f.parent, f.request(), exec('one')), { code: 'AUDIT_IO' });
  assert.equal(f.calls.length, 0); assert.equal(f.router.runtime.ledger.state(f.parent.id).active.size, 0);
  assert.equal(f.router.runtime.ledger.state(f.parent.id).paused, true);
  await assert.rejects(f.router.run(f.parent, f.request(), exec('two')), { code: 'RECOVERY_REQUIRED' });
});

test('an immutable native error cannot prevent unknown settlement or allow another creation', async () => {
  const failure = Object.freeze(new Error('lost response'));
  const f = fixture({ invokeNative: async () => { throw failure; } });
  await assert.rejects(f.router.run(f.parent, f.request(), exec('first')), error => error === failure);
  assert.deepEqual(f.journal.load().map(record => record.status), ['intent', 'unknown']);
  await assert.rejects(f.router.run(f.parent, f.request(), exec('second')), { code: 'RECOVERY_REQUIRED' });
});

test('audit failure after native publication is conservative unknown and never opens retry capacity', async () => {
  const journal = new MemoryJournal(), append = journal.append.bind(journal);
  journal.append = record => { if (record.status === 'accepted') throw Object.assign(new Error('lost audit write'), { code: 'AUDIT_IO' }); append(record); };
  const f = fixture({ journal });
  await assert.rejects(f.router.run(f.parent, f.request(), exec('one')), { code: 'AUDIT_IO' });
  assert.equal(f.calls.length, 1);
  assert.deepEqual(journal.load().map(record => record.status), ['intent', 'unknown']);
  assert.equal(journal.load().at(-1).childId, 'child-1');
  f.router.settle(f.parent.id, 'child-1');
  assert.deepEqual(journal.load().map(record => record.status), ['intent', 'unknown']);
  await assert.rejects(f.router.run(f.parent, f.request(), exec('two')), { code: 'RECOVERY_REQUIRED' });
  assert.equal(f.calls.length, 1);
  const recovered = fixture({ journal });
  await assert.rejects(recovered.router.run(recovered.parent, recovered.request(), exec('after-restart')), { code: 'RECOVERY_REQUIRED' });
  assert.equal(recovered.calls.length, 0);
});

test('missing host execution identity is rejected instead of becoming an undefined idempotency key', async () => {
  const f = fixture();
  await assert.rejects(async () => f.router.run(f.parent, f.request(), {}));
  assert.equal(f.calls.length, 0);
});

test('request validation precedes fingerprint serialization and never evaluates model-controlled getters', async () => {
  const f = fixture(); let invoked = false;
  const raw = f.request(); Object.defineProperty(raw, 'prompt', { enumerable: true, get() { invoked = true; return 'unsafe'; } });
  await assert.rejects(async () => f.router.run(f.parent, raw, exec('unsafe')), { code: 'INVALID_REQUEST' });
  assert.equal(invoked, false);
  assert.equal(f.calls.length, 0);
});

test('closed, stale-policy, subagent-origin and pre-aborted requests fail before creation', async () => {
  const f = fixture();
  await assert.rejects(f.router.run(f.parent, f.request({ policy_revision: 'stale' }), exec('stale')), { code: 'STALE_POLICY' });
  const nested = { ...f.parent, session: { header: { origin: 'subagent' } } };
  await assert.rejects(f.router.run(nested, f.request(), exec('nested')), { code: 'ROOT_ONLY' });
  const abort = new AbortController(); abort.abort();
  await assert.rejects(f.router.run(f.parent, f.request(), exec('cancelled', abort.signal)), { code: 'CANCELLED' });
  f.router.close();
  assert.throws(() => f.router.run(f.parent, f.request(), exec('closed')), { code: 'ROUTER_DISABLED' });
  assert.equal(f.calls.length, 0);
});

test('settlement audit failure pauses internally, snapshots unknown, and duplicate end never retries ambiguous writes', async () => {
  const journal=new MemoryJournal(),append=journal.append.bind(journal);let settlementWrites=0;
  journal.append=record=>{if(record.status==='settled'){settlementWrites++;throw Object.assign(new Error('fsync failure'),{code:'AUDIT_IO'});}append(record);};
  const f=fixture({journal});const result=await f.router.run(f.parent,f.request(),exec('one'));
  assert.throws(()=>f.router.settle(f.parent.id,result.childId),{code:'AUDIT_IO'});
  assert.equal(f.router.runtime.ledger.state(f.parent.id).paused,true);
  f.router.settle(f.parent.id,result.childId);assert.equal(settlementWrites,1);
  const [snapshot]=await f.router.decisions(f.parent);assert.equal(snapshot.status,'unknown');assert.equal(snapshot.settled,false);
  await assert.rejects(f.router.run(f.parent,f.request(),exec('two')),{code:'RECOVERY_REQUIRED'});
});

test('concurrent end-before-receipt events remain isolated by exact parent and child identity', async () => {
  const a=deferred(),b=deferred(),entered=deferred();let starts=0;
  const f=fixture({invokeNative:async()=>{const index=++starts;if(index===2)entered.resolve();await (index===1?a.promise:b.promise);return {kind:'activation',childId:'c'+index};}});
  const one=f.router.run(f.parent,f.request({target:target('a')}),exec('one'));
  const two=f.router.run(f.parent,f.request({target:target('b')}),exec('two'));
  await entered.promise;
  f.router.settle('foreign','c1');f.router.settle(f.parent.id,'c2');f.router.settle(f.parent.id,'c1');
  b.resolve();await two;a.resolve();await one;
  f.router.settle(f.parent.id,'c1');f.router.settle(f.parent.id,'c2');
  assert.deepEqual(f.journal.load().map(r=>r.status),['intent','intent','accepted','settled','accepted','settled']);
  assert.equal(f.router.runtime.ledger.state(f.parent.id).active.size,0);
});

test('native activation without a nonempty bounded identity remains unknown', async () => {
  for(const childId of ['', ' ', 'x'.repeat(501)]) {
    const f=fixture({invokeNative:async()=>({kind:'activation',childId})});
    await assert.rejects(f.router.run(f.parent,f.request(),exec('empty')),{code:'START_UNKNOWN'});
    assert.equal(f.router.runtime.ledger.state(f.parent.id).paused,true);
  }
});

test('native beforeDispatch fence also checks cancellation and live authorization after preparation', async () => {
  for(const change of ['cancel','authorization']) {
    const entered=deferred(),release=deferred(),controller=new AbortController();let allowed=auth(['a','b']),dispatches=0;
    const f=fixture({readAuthorization:()=>allowed,invokeNative:async(_args,_exec,beforeDispatch)=>{
      entered.resolve();await release.promise;
      try { beforeDispatch(); } catch(error) { error.definitelyNotStarted=true;throw error; }
      dispatches++;return {kind:'activation',childId:'must-not-start'};
    }});
    const running=f.router.run(f.parent,f.request({target:target('a')}),exec('fence-'+change,controller.signal));await entered.promise;
    if(change==='cancel')controller.abort();else allowed=auth(['b']);release.resolve();
    await assert.rejects(running,{code:change==='cancel'?'CANCELLED':'STALE_AUTHORIZATION',definitelyNotStarted:true});
    assert.equal(dispatches,0);assert.deepEqual(f.journal.load().map(record=>record.status),['intent','rejected']);
  }
})

test('request contract rejects unknown fields before metadata or native execution',async()=>{
  let resolutions=0;const f=fixture({resolveModel:async()=>{resolutions++;return metadata;}});
  for(const field of ['unexpected','provider','model','effort','name','candidate_id','role_id','level']) {
    assert.throws(()=>f.router.run(f.parent,f.request({[field]:'old'}),exec(field)),{code:'INVALID_REQUEST'});
    assert.equal(resolutions,0);assert.equal(f.calls.length,0);assert.deepEqual(f.journal.load(),[]);
  }
  assert.throws(()=>normalizeRequest(f.request({candidate_id:''})),{code:'INVALID_REQUEST'});
  let invoked=0;
  const unsafe=Object.defineProperty(target('a'),'model',{enumerable:true,get(){invoked++;return 'model-a';}});
  for(const value of [null,{},'b',{provider:'provider-b',model:'model-b'},{...target('b'),effort:'default'},
    {...target('b'),id:'legacy'},unsafe,Object.create(target('b'))]) {
    assert.throws(()=>normalizeRequest(f.request({target:value})),{code:'INVALID_REQUEST'});
  }
  assert.equal(invoked,0);
  assert.throws(()=>normalizeRequest(f.request({selection_reason:'x'.repeat(1001)})),{code:'INVALID_REQUEST'});
  assert.throws(()=>normalizeRequest(f.request({name:'worker'})),{code:'INVALID_REQUEST'});
  assert.throws(()=>normalizeRequest(f.request({cwd:'elsewhere'})),/cwd/);
});
test('only the exact selected target resolves and selection metadata never enters native args',async()=>{
  const resolutions=[],f=fixture({resolveModel:async(provider,model)=>{resolutions.push([provider,model]);return metadata;}});
  const value=await f.router.run(f.parent,f.request({target:target('b')}),exec('chosen'));
  assert.deepEqual(resolutions,[['provider-b','model-b']]);assert.equal(value.candidateId,routeId(target('b')));assert.equal(value.routingReason,'explicit-model');
  for(const field of ['target','policy_revision','candidate_id','selection_reason','role_id','level']) assert.equal(field in f.calls[0],false);
  assert.equal(JSON.stringify(f.journal.load()).includes('sensitive explanation'),false);
  assert.ok(f.journal.load().every(row=>row.candidateId===routeId(target('b'))&&row.modelId===JSON.stringify(['provider-b','model-b'])));
  const unknown=fixture({resolveModel:async()=>{throw Error('must not resolve');}});
  await assert.rejects(unknown.router.run(unknown.parent, unknown.request({target:target('missing')}),exec('missing')),{code:'NO_ROUTE'});
  assert.equal(unknown.calls.length,0);
});
test('selected target metadata failure cannot trigger resolving or creating a different model',async()=>{
  const resolved=[],f=fixture({resolveModel:async(provider)=>{resolved.push(provider);throw Error('catalog offline');}});
  await assert.rejects(f.router.run(f.parent,f.request({target:target('b')}),exec('offline')),{code:'NO_ROUTE'});
  assert.deepEqual(resolved,['provider-b']);assert.equal(f.calls.length,0);assert.deepEqual(f.journal.load(),[]);
});
test('same-model targets share active quota across distinct effort identities',async()=>{
  const high=target('a','high');
  const f=fixture({config:{targets:[target('a'),high],limits:{maxActivePerModel:1}}});
  const first=await f.router.run(f.parent,f.request({target:target('a')}),exec('low'));
  await assert.rejects(f.router.run(f.parent,f.request({target:high}),exec('high-denied')),{code:'MODEL_CAPACITY'});
  assert.equal(f.calls.length,1);f.router.settle(f.parent.id,first.childId);
  const second=await f.router.run(f.parent,f.request({target:high}),exec('high-allowed'));
  assert.equal(second.selected.effort,'high');assert.equal(f.calls[1].reasoning_effort,'high');
  assert.equal(second.candidateId,routeId(high));assert.notEqual(second.candidateId,first.candidateId);
});
test('explicit no-effort metadata omits effort in native calls and preflight',async()=>{
  for(const reasoning of [undefined,{efforts:[]}]) {
    let prepared;const info={inputModalities:['text'],context:{contextWindow:1000},...(reasoning===undefined?{}:{reasoning})};
    const config={targets:[target('a',null)]};
    const f=fixture({config,resolveModel:async()=>info,preflight:async options=>{prepared=options;}});
    const result=await f.router.run(f.parent,f.request({target:target('a',null)}),exec('no-effort'));
    assert.equal(result.selected.effort,null);assert.equal('reasoning_effort' in f.calls[0],false);assert.equal('reasoningEffort' in prepared,false);
  }
});
test('unknown or malformed metadata never manufactures no-effort support or invokes getters',async()=>{
  let invoked=0;const getter=Object.defineProperty({...metadata},'reasoning',{enumerable:true,get(){invoked++;return undefined;}});
  for(const info of [undefined,null,{},getter,{...metadata,reasoning:null},{...metadata,reasoning:{}},{...metadata,reasoning:{efforts:['']}},{...metadata,reasoning:{efforts:['default']}}]) {
    const f=fixture({config:{targets:[target('a',null)]},resolveModel:async()=>info});
    await assert.rejects(f.router.run(f.parent,f.request({target:target('a',null)}),exec('no-fabrication')),{code:'NO_ROUTE'});assert.equal(f.calls.length,0);
  }
  assert.equal(invoked,0);
});
test('authorization loss after intent is rejected without native effects or replay',async()=>{
  let allowed=auth(['a','b']);const journal=new MemoryJournal(),append=journal.append.bind(journal);
  journal.append=record=>{append(record);if(record.status==='intent')allowed=auth(['b']);};
  const f=fixture({journal,readAuthorization:()=>allowed});const run=f.router.run(f.parent,f.request(),exec('lost-after-intent'));
  await assert.rejects(run,{code:'STALE_AUTHORIZATION'});assert.equal(f.router.run(f.parent,f.request(),exec('lost-after-intent')),run);
  assert.equal(f.calls.length,0);assert.deepEqual(journal.load().map(row=>row.status),['intent','rejected']);assert.equal(f.router.runtime.ledger.state(f.parent.id).paused,false);
});
test('invalid audit formats are rejected without mutation or attempting a new child',()=>{
  for(const old of [{kind:'teammate'},{kind:'subagent',candidateId:'a',unexpected:true}]){
    const journal=new MemoryJournal(),base={decisionId:'old',parentId:'root-session',policyRevision:'old',modelId:'old',provider:'p',model:'m',effort:'low',...old};
    journal.append({...base,status:'intent'});journal.append({...base,status:'accepted',childId:'old-child'});
    const before=journal.load();assert.throws(()=>fixture({journal}),{code:'AUDIT_FORMAT_UNSUPPORTED'});assert.deepEqual(journal.load(),before);
  }
});

test('read-only decisions preserve recorded candidate identities and never reinterpret recovery as completion',async()=>{
  const empty=fixture();assert.deepEqual(await empty.router.decisions(empty.parent),[]);assert.deepEqual(empty.journal.load(),[]);
  const journal=new MemoryJournal();const base={decisionId:'recorded',candidateId:'recorded-candidate',parentId:'root-session',policyRevision:'old',modelId:'old-model-alias',provider:'old-provider',model:'old-model',effort:'high',kind:'subagent'};
  journal.append({...base,status:'intent',time:1});journal.append({...base,status:'accepted',childId:'old-child',time:2});
  const before=structuredClone(journal.load());const f=fixture({journal,readChildRoute:async()=>{throw Object.assign(Error('foreign'),{code:'CHILD_SCOPE'});}});
  for(let i=0;i<2;i++){const [card]=await f.router.decisions(f.parent);assert.equal(card.status,'unknown');assert.equal(card.accepted,true);assert.equal(card.settled,false);assert.equal(card.observed,null);}
  assert.deepEqual(journal.load(),before);assert.equal(f.router.runtime.ledger.state(f.parent.id).paused,true);
  await assert.rejects(f.router.run(f.parent,f.request(),exec('paused')),{code:'RECOVERY_REQUIRED'});assert.equal(f.calls.length,0);
  const off=fixture({config:{enabled:false,targets:[]}});assert.deepEqual(await off.router.decisions(off.parent),[]);
  assert.throws(()=>off.router.run(off.parent, off.request(),exec('off')),{code:'ROUTER_DISABLED'});assert.deepEqual(off.journal.load(),[]);
});
