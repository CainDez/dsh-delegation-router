import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveRouter } from '../src/live-router.js';
import { normalizePolicy } from '../src/config.js';
import { digest } from '../src/runtime.js';
import { MemoryJournal } from './memory-journal.js';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
class CountingJournal extends MemoryJournal { closes = 0; close() { this.closes++; } }
const target = suffix => ({ provider: 'provider-' + suffix, model: 'model-' + suffix, effort:'low' });
const routeId = ({provider, model, effort}) => 'route:' + digest([provider, model, effort]);
const policy = extra => normalizePolicy({ enabled: true, pool: { targets: [target('a')], preference: 'balanced' }, capabilities: [], ...extra });
const switchToB = { pool: { targets: [target('b')], preference: 'balanced' } };
const execution = (callId, signal) => ({ callId, signal });
const metadata = { inputModalities: ['text'], context: { contextWindow: 100000 }, reasoning: { efforts: ['low', 'high'], defaultEffort: 'low' } };
function fixture(overrides = {}) {
  const owners = [], starts = [], paths = [];
  const parent = Object.freeze({ id: 'parent', provider: 'parent-provider', model: 'parent-model', session: Object.freeze({ header: Object.freeze({ origin: 'root' }) }) });
  let current = { policy: policy(overrides.policy), auditFile: 'C:/audit/router.jsonl' };
  let readError;
  const { policy: _, createJournal, ...dependencies } = overrides;
  const router = new LiveRouter({
    readConfig: () => { if (readError) throw readError; return current; },
    createJournal: path => { paths.push(path); const journal = createJournal ? createJournal(path) : new CountingJournal(); owners.push(journal); return journal; },
    resolveModel: async () => structuredClone(metadata),
    readAuthorization: () => ['a', 'b'].map(id => ({ provider: 'provider-' + id, model: 'model-' + id })),
    preflight: async () => {},
    invokeNative: async args => { starts.push(args); return { kind: 'activation', childId: 'child-' + starts.length }; },
    estimateContext: () => 100,
    ...dependencies,
  });
  return { router, parent, owners, starts, paths,
    request(id = 'a') {
      return { prompt: 'Bounded child work', description: 'child work', target: target(id), policy_revision: digest(current.policy) };
    },
    get current() { return current; },
    replace(extra, auditFile = current.auditFile) { current = { policy: policy(extra), auditFile }; return current; },
    candidate(extra, auditFile = current.auditFile) { return { policy: policy(extra), auditFile }; },
    setReadError(error) { readError = error; },
  };
}
const fails = (fn, code) => assert.rejects(async () => fn(), { code });

test('disabled status and disabled admissions do not acquire an audit owner', async () => {
  const f = fixture({ policy: { enabled: false } });
  assert.equal(f.router.status().enabled, false);
  assert.equal(f.router.status().activeRevision, null);
  assert.equal(f.router.status().configurationPending, false);
  await fails(() => f.router.run(f.parent, f.request(), execution('disabled')), 'ROUTER_DISABLED');
  assert.equal(f.owners.length, 0); assert.equal(f.starts.length, 0);
  f.router.close(); assert.equal(f.owners.length, 0);
});

test('first enable lazily creates one owner and preserves parent Agent options', async () => {
  const f = fixture({ policy: { enabled: false } }), before = structuredClone(f.parent);
  const enabled = f.candidate(switchToB);
  assert.doesNotThrow(() => f.router.validateUpdate(enabled));
  assert.equal(f.owners.length, 0);
  f.replace(switchToB);
  const result = await f.router.run(f.parent, f.request('b'), execution('first'));
  assert.equal(result.selected.model, 'model-b');
  assert.equal(f.owners.length, 1); assert.deepEqual(f.paths, ['C:/audit/router.jsonl']);
  assert.deepEqual(f.parent, before);
  assert.equal(f.router.status().configurationPending, false);
  assert.equal(f.router.status().configuredRevision, f.router.status().activeRevision);
  f.router.close();
});

test('revision switch uses the new route while old call identity returns the exact original receipt', async () => {
  const f = fixture(), input = f.request(), one = f.router.run(f.parent, input, execution('one'));
  const result = await one; f.router.settle(f.parent.id, result.childId);
  const oldRuntime = f.router.runtime;
  f.router.validateUpdate(f.candidate(switchToB));
  f.replace(switchToB);
  const second = await f.router.run(f.parent, f.request('b'), execution('two'));
  assert.equal(second.selected.model, 'model-b');
  assert.notEqual(f.router.runtime, oldRuntime);
  const replay = f.router.run(f.parent, input, execution('one'));
  assert.equal(replay, one); assert.deepEqual(await replay, result);
  assert.equal(f.starts.length, 2); assert.equal(f.owners.length, 1); assert.equal(f.owners[0].closes, 0);
  assert.throws(() => f.router.run(f.parent, f.request('b'), execution('one')), { code: 'CALL_ID_REUSE' });
  assert.throws(() => f.router.run(f.parent, { ...input, prompt: 'Changed task' }, execution('one')), { code: 'CALL_ID_REUSE' });
  f.router.close(); assert.equal(f.owners[0].closes, 1);
});

test('saved disabled or malformed configuration never causes an old host call to start twice', async () => {
  const f = fixture(), input = f.request(), original = f.router.run(f.parent, input, execution('one'));
  await original; f.replace({ enabled: false });
  assert.equal(f.router.run(f.parent, input, execution('one')), original);
  f.setReadError(Object.assign(new Error('Malformed saved config'), { code: 'INVALID_CONFIG' }));
  assert.equal(f.router.run(f.parent, input, execution('one')), original);
  assert.equal(f.starts.length, 1);
  assert.equal(f.router.status().configurationError.code, 'INVALID_CONFIG');
  f.router.close();
});

test('preference changes keep one ledger and preserve each child’s revision, capacity and replay identity', async t => {
  const limits = {maxActivePerModel: 2};
  const f = fixture({policy: {limits}}), {router, parent} = f;
  t.after(() => router.close());
  const old = f.request(), first = router.run(parent, old, execution('first'));
  const a = await first, runtime = router.runtime, ledger = runtime.ledger;
  const next = {limits, pool: {...f.current.policy.pool, preference: 'quality'}};
  router.validateUpdate(f.candidate(next));
  assert.equal(router.status().activeRevision, old.policy_revision); // Validation is not activation.
  f.replace(next);
  const fresh = f.request();
  assert.notEqual(fresh.policy_revision, old.policy_revision);
  assert.equal(router.status().configurationPending, true);
  assert.equal(router.run(parent, old, execution('first')), first);
  await fails(() => router.run(parent, old, execution('stale')), 'STALE_POLICY');
  const b = await router.run(parent, fresh, execution('second'));
  assert.equal(router.runtime, runtime); assert.equal(runtime.ledger, ledger);
  assert.equal(runtime.config.pool.preference, 'quality');
  assert.equal(router.status().activeRevision, fresh.policy_revision);
  assert.equal(router.status().configurationPending, false);
  await fails(() => router.run(parent, fresh, execution('over-limit')), 'MODEL_CAPACITY');
  assert.equal(f.starts.length, 2); assert.equal(f.owners.length, 1);
  router.settle(parent.id, b.childId);
  assert.equal(router.pending(), true);
  assert.throws(() => router.validateUpdate(f.candidate(switchToB)), {code: 'CONFIG_BUSY'});
  router.settle(parent.id, a.childId);
  assert.equal(router.pending(), false);
  for (const [child, input] of [[a, old], [b, fresh]]) {
    const rows = runtime.journal.load().filter(row => row.decisionId === child.decisionId);
    assert.deepEqual(rows.map(row => row.status), ['intent','accepted','settled']);
    assert.ok(rows.every(row => row.policyRevision === input.policy_revision));
  }
});

test('preference switches before the first microtask and during preparation keep the admitted revision', async t => {
  const entered = deferred(), release = deferred();
  const f = fixture({resolveModel: async () => { entered.resolve(); await release.promise; return metadata; }});
  const {router, parent} = f;
  t.after(() => router.close());
  const old = f.request(), first = router.run(parent, old, execution('before'));
  const change = preference => {
    f.replace({pool: {...f.current.policy.pool, preference}});
    router.ensure();
  };
  const [child] = await Promise.all([first, (async () => {
    try {
      change('economy');
      await entered.promise;
      change('quality');
    } finally { release.resolve(); }
  })()]);
  router.settle(parent.id, child.childId);
  assert.ok(f.owners[0].load().every(row => row.policyRevision === old.policy_revision));
  assert.equal(router.status().activeRevision, f.request().policy_revision);
  assert.equal(f.starts.length, 1);
});

test('a preference refresh does not clear recovered pauses or give the old child a new revision', async t => {
  const journal = recordedAcceptedJournal(), f = fixture({createJournal: () => journal});
  t.after(() => f.router.close());
  const runtime = f.router.ensure(), before = journal.load();
  const next = {pool: {...f.current.policy.pool, preference:'custom'}};
  f.router.validateUpdate(f.candidate(next)); f.replace(next);
  assert.equal(f.router.ensure(), runtime);
  await fails(() => f.router.run(f.parent, f.request(), execution('paused')), 'RECOVERY_REQUIRED');
  assert.deepEqual(journal.load(), before);
  f.router.reconcile('parent', 'old-child', terminalEvidence());
  assert.equal(journal.load().at(-1).policyRevision, before[0].policyRevision);
  assert.equal(f.router.pending(), false);
});

test('prepare inFlight guard rejects policy updates before any intent or native creation', async () => {
  const entered = deferred(), release = deferred();
  const f = fixture({ resolveModel: async () => { entered.resolve(); await release.promise; return metadata; } });
  const running = f.router.run(f.parent, f.request(), execution('one'));
  await entered.promise;
  assert.equal(f.router.status().inFlight, 1);
  assert.equal(f.router.status().switchingBlocked, true);
  assert.deepEqual(f.owners[0].load(), []);
  assert.throws(() => f.router.validateUpdate(f.candidate(switchToB)), { code: 'CONFIG_BUSY' });
  assert.doesNotThrow(() => f.router.validateUpdate(f.current));
  release.resolve(); const result = await running;
  f.router.settle(f.parent.id, result.childId);
  assert.doesNotThrow(() => f.router.validateUpdate(f.candidate(switchToB)));
  f.router.close();
});

test('creation preflight participates in the update guard and rejection releases inFlight without an audit intent', async () => {
  const entered = deferred(), release = deferred();
  const f = fixture({ preflight: async () => { entered.resolve(); await release.promise; throw Object.assign(Error('preflight refused'),{code:'PREFLIGHT'}); } });
  const running = f.router.run(f.parent, f.request(), execution('preflight')); await entered.promise;
  assert.equal(f.router.inFlight, 1);
  assert.throws(() => f.router.validateUpdate(f.candidate(switchToB)), { code: 'CONFIG_BUSY' });
  release.resolve(); await assert.rejects(running,{code:'PREFLIGHT'});
  assert.equal(f.router.inFlight, 0); assert.deepEqual(f.owners[0].load(), []);
  assert.equal(f.starts.length, 0);
  assert.doesNotThrow(() => f.router.validateUpdate(f.candidate(switchToB)));
  f.router.close();
});

test('accepted live children block revisions until their lifecycle settlement, not merely until run resolves', async () => {
  const f = fixture(); const child = await f.router.run(f.parent, f.request(), execution('one'));
  assert.equal(f.router.inFlight, 0); assert.equal(f.router.pending(), true);
  assert.throws(() => f.router.validateUpdate(f.candidate(switchToB)), { code: 'CONFIG_BUSY' });
  f.router.settle(f.parent.id, child.childId);
  assert.equal(f.router.pending(), false);
  assert.doesNotThrow(() => f.router.validateUpdate(f.candidate(switchToB)));
  f.replace(switchToB); await f.router.run(f.parent, f.request('b'), execution('later'));
  assert.equal(f.owners.length, 1);
  f.router.close();
});

test('bypassing the pre-save guard still cannot switch routes while children are active', async () => {
  const f = fixture(); const child = await f.router.run(f.parent, f.request(), execution('one'));
  f.replace(switchToB);
  assert.equal(f.router.status().configurationPending, true);
  await fails(() => f.router.run(f.parent, f.request('b'), execution('two')), 'CONFIG_BUSY');
  assert.equal(f.starts.length, 1);
  f.router.settle(f.parent.id, child.childId);
  assert.equal(f.router.pending(), false);
  const second = await f.router.run(f.parent, f.request('b'), execution('three'));
  assert.equal(second.selected.model, 'model-b');
  f.router.close();
});

test('disable blocks new work immediately without disposing the runtime needed for settle', async () => {
  const f = fixture(); const first = await f.router.run(f.parent, f.request(), execution('one'));
  const runtime = f.router.runtime;
  assert.doesNotThrow(() => f.router.validateUpdate(f.candidate({ ...switchToB, enabled: false })));
  f.replace({ ...switchToB, enabled: false });
  await fails(() => f.router.run(f.parent, f.request('b'), execution('disabled')), 'ROUTER_DISABLED');
  assert.equal(f.router.runtime, runtime); assert.equal(f.owners[0].closes, 0);
  f.router.settle(f.parent.id, first.childId);
  assert.deepEqual(f.owners[0].load().map(r => r.status), ['intent', 'accepted', 'settled']);
  f.router.validateUpdate(f.candidate(switchToB));
  f.replace(switchToB);
  const next = await f.router.run(f.parent, f.request('b'), execution('after-enable'));
  assert.equal(next.selected.model, 'model-b');
  assert.equal(f.owners.length, 1);
  f.router.close();
});

test('configuration changing during metadata await rejects the old plan before native publication', async () => {
  const entered = deferred(), release = deferred();
  const f = fixture({ resolveModel: async () => { entered.resolve(); await release.promise; return metadata; } });
  const running = f.router.run(f.parent, f.request(), execution('one')); await entered.promise;
  f.replace(switchToB); release.resolve();
  await assert.rejects(running, { code: 'STALE_CONFIG' });
  assert.equal(f.starts.length, 0); assert.equal(f.router.inFlight, 0);
  assert.deepEqual(f.owners[0].load(), []);
  const later = await f.router.run(f.parent, f.request('b'), execution('two'));
  assert.equal(later.selected.model, 'model-b');
  assert.equal(f.owners.length, 1);
  f.router.close();
});

test('configuration disabling during preflight rejects old options rather than publishing them', async () => {
  const entered = deferred(), release = deferred();
  const f = fixture({ preflight: async () => { entered.resolve(); await release.promise; } });
  const running = f.router.run(f.parent, f.request(), execution('one')); await entered.promise;
  f.replace({ enabled: false }); release.resolve();
  await assert.rejects(running, { code: 'STALE_CONFIG' });
  assert.equal(f.starts.length, 0); assert.equal(f.router.inFlight, 0);
  f.router.close();
});

test('last synchronous revision check rejects configuration changed by intent publication before native dispatch', async () => {
  let f, changed = false;
  class UpdatingJournal extends CountingJournal { append(record) { super.append(record); if (record.status === 'intent' && !changed) { changed = true; f.replace(switchToB); } } }
  f = fixture({ createJournal: () => new UpdatingJournal() });
  await fails(() => f.router.run(f.parent, f.request(), execution('one')), 'STALE_CONFIG');
  assert.equal(f.starts.length, 0);
  assert.deepEqual(f.owners[0].load().map(record => record.status), ['intent', 'rejected']);
  const next = await f.router.run(f.parent, f.request('b'), execution('two'));
  assert.equal(next.selected.model, 'model-b');
  assert.equal(f.owners.length, 1);
  f.router.close();
});

test('coordinator routes an end-before-receipt event to the original runtime and permits a later revision', async () => {
  let f;
  f = fixture({ invokeNative: async () => { f.router.settle(f.parent.id, 'fast-child'); return { kind: 'activation', childId: 'fast-child' }; } });
  await f.router.run(f.parent, f.request(), execution('one'));
  assert.deepEqual(f.owners[0].load().map(record => record.status), ['intent', 'accepted', 'settled']);
  assert.equal(f.router.pending(), false);
  assert.doesNotThrow(() => f.router.validateUpdate(f.candidate(switchToB)));
  f.replace(switchToB);
  const next = await f.router.run(f.parent, f.request('b'), execution('later'));
  assert.equal(next.candidateId, routeId(target('b')));
  assert.equal(f.owners.length, 1);
  f.router.close();
});

test('unknown outcomes retain parent pause across revisions and preserve failed call receipts', async () => {
  let starts = 0;
  const f = fixture({ invokeNative: async () => { starts++; throw Object.assign(new Error('reply lost'), { code: 'TRANSPORT' }); } });
  const input = f.request(), first = f.router.run(f.parent, input, execution('one'));
  await assert.rejects(first, { code: 'TRANSPORT' });
  assert.deepEqual(f.owners[0].load().map(r => r.status), ['intent', 'unknown']);
  assert.equal(f.router.pending(), true);
  assert.throws(()=>f.router.validateUpdate(f.candidate(switchToB)),{code:'CONFIG_BUSY'});
  await fails(() => f.router.run(f.parent, f.request(), execution('two')), 'RECOVERY_REQUIRED');
  f.replace(switchToB);
  await fails(() => f.router.run(f.parent,f.request('b'),execution('changed')), 'CONFIG_BUSY');
  f.router.settle(f.parent.id, 'late-child');
  assert.deepEqual(f.owners[0].load().map(r => r.status), ['intent', 'unknown']);
  assert.equal(f.router.run(f.parent, input, execution('one')), first);
  assert.equal(starts, 1); assert.equal(f.owners.length, 1);
  f.router.close();
});

test('fresh runtime after a limit edit counts only outstanding reservations and retains settled evidence', async () => {
  const f = fixture();
  const first = await f.router.run(f.parent, f.request(), execution('one'));
  f.router.settle(f.parent.id, first.childId);
  const next = { limits: { maxActivePerModel: 1 } };
  f.router.validateUpdate(f.candidate(next)); f.replace(next);
  const second = await f.router.run(f.parent, f.request(), execution('two'));
  await fails(() => f.router.run(f.parent, f.request(), execution('three')), 'MODEL_CAPACITY');
  assert.equal(f.starts.length, 2); assert.equal(f.router.runtime.ledger.state(f.parent.id).active.size, 1);
  f.router.settle(f.parent.id, second.childId);
  assert.deepEqual(f.owners[0].load().map(r => r.status), ['intent', 'accepted', 'settled', 'intent', 'accepted', 'settled']);
  assert.equal(f.owners.length, 1);
  f.router.close();
});

test('fixed audit file cannot be changed by either validation or execution after initialization', async () => {
  const f = fixture(); const first=await f.router.run(f.parent, f.request(), execution('initial')); f.router.settle(f.parent.id,first.childId);
  assert.throws(() => f.router.validateUpdate(f.candidate({}, 'C:/audit/other.jsonl')), { code: 'AUDIT_PATH_RELOAD_REQUIRED' });
  assert.throws(() => f.router.validateUpdate(f.candidate({ enabled: false }, 'C:/audit/other.jsonl')), { code: 'AUDIT_PATH_RELOAD_REQUIRED' });
  f.replace({}, 'C:/audit/other.jsonl');
  await fails(() => f.router.run(f.parent, f.request(), execution('one')), 'AUDIT_PATH_RELOAD_REQUIRED');
  assert.equal(f.owners.length, 1); assert.equal(f.starts.length, 1);
  f.router.close();
});

test('corrupt first recovery closes the fresh owner and does not publish a partial runtime', async () => {
  const f = fixture({ createJournal: () => { const journal = new CountingJournal(); journal.records = [{ decisionId: 'd', parentId: 'p', status: 'invalid' }]; return journal; } });
  await fails(() => f.router.run(f.parent, f.request(), execution('one')), 'AUDIT_CORRUPT');
  assert.equal(f.owners.length, 1); assert.equal(f.owners[0].closes, 1);
  assert.equal(f.router.journal, undefined); assert.equal(f.router.runtime, undefined);
  assert.equal(f.starts.length, 0);
  f.router.close(); assert.equal(f.owners[0].closes, 1);
});

test('initial journal read failure closes its fresh owner even before runtime recovery starts', async () => {
  class BrokenJournal extends CountingJournal { load() { throw Object.assign(new Error('unreadable journal'), { code: 'AUDIT_IO' }); } }
  const f = fixture({ createJournal: () => new BrokenJournal() });
  await fails(() => f.router.run(f.parent, f.request(), execution('initial')), 'AUDIT_IO');
  assert.equal(f.owners.length, 1); assert.equal(f.owners[0].closes, 1);
  assert.equal(f.router.runtime, undefined); assert.equal(f.router.journal, undefined);
  f.router.close(); assert.equal(f.owners[0].closes, 1);
});

test('closing after multiple successful revisions releases the real owner exactly once', async () => {
  const f = fixture();
  const first=await f.router.run(f.parent, f.request(), execution('initial'));f.router.settle(f.parent.id,first.childId);
  let call=0;
  for (const routes of [switchToB, {}, switchToB]) { f.replace(routes); const child=await f.router.run(f.parent, f.request(routes === switchToB ? 'b' : 'a'), execution('revision-'+call++));f.router.settle(f.parent.id,child.childId); }
  assert.equal(f.owners.length, 1); assert.equal(f.owners[0].closes, 0);
  f.router.close(); f.router.close();
  assert.equal(f.owners[0].closes, 1);
  await fails(() => f.router.run(f.parent, f.request(), execution('closed')), 'ROUTER_DISABLED');
  assert.equal(f.owners.length, 1);
});

test('call identities with separator characters do not replay another parent’s receipt', async () => {
  const f = fixture();
  const one = await f.router.run(f.parent, f.request(), execution('part:one'));
  const two = await f.router.run({ ...f.parent, id: 'parent:part' }, f.request(), execution('one'));
  assert.notEqual(one.childId, two.childId);
  assert.equal(f.starts.length, 2);
  f.router.close();
});

test('invalid request identities cannot enter the receipt cache or create a child', async () => {
  const f = fixture();
  await fails(() => f.router.run(f.parent, f.request(), {}), 'INVALID_REQUEST');
  await fails(() => f.router.run(f.parent, f.request(), execution('')), 'INVALID_REQUEST');
  await fails(() => f.router.run(f.parent, f.request(), execution('x'.repeat(501))), 'INVALID_REQUEST');
  await fails(() => f.router.run(f.parent, { ...f.request(), unexpected: true }, execution('unsafe')), 'INVALID_REQUEST');
  await fails(() => f.router.run(f.parent, { ...f.request(), candidate_id: 'a' }, execution('legacy')), 'INVALID_REQUEST');
  const { target: selected, policy_revision, ...task } = f.request();
  for (const fields of [{}, { target: selected }, { policy_revision }, { role_id: 'worker', level: 1, policy_revision }]) {
    await fails(() => f.router.run(f.parent, { ...task, ...fields }, execution('incomplete')), 'INVALID_REQUEST');
  }
  assert.equal(f.router.calls.size, 0); assert.equal(f.owners.length, 0);
  f.router.close();
});

test('decision read is lazy even when enabled and never opens a journal or runtime',async()=>{
  for(const enabled of [true,false]){
    const f=fixture({policy:{enabled}});
    assert.deepEqual(await f.router.decisions(f.parent),[]);assert.equal(f.owners.length,0);assert.equal(f.router.runtime,undefined);
    await assert.rejects(f.router.decisions(f.parent,{limit:101}),{code:'INVALID_REQUEST'});assert.equal(f.owners.length,0);
    await assert.rejects(f.router.decisions({id:'child',session:{header:{origin:'subagent'}}}),{code:'ROOT_ONLY'});
  }
});

test('decision snapshots isolate parents, distinguish acceptance from actual request, and survive disable settlement',async()=>{
  let observed=null;
  const f=fixture({readChildRoute:async()=>observed});
  const result=await f.router.run(f.parent,f.request('a'),execution('first'));
  const [accepted]=await f.router.decisions(f.parent);assert.equal(accepted.status,'accepted');assert.equal(accepted.observed,null);assert.equal(accepted.candidateId,routeId(target('a')));
  assert.deepEqual(await f.router.decisions({id:'foreign',session:{header:{origin:'root'}}}),[]);
  observed={provider:'actual',model:'request',effort:'high',secret:'credential'};
  assert.equal((await f.router.decisions(f.parent))[0].status,'observed');
  const disabled=f.candidate({enabled:false});f.router.validateUpdate(disabled);f.replace({enabled:false});
  f.router.settle(f.parent.id,result.childId);f.router.settle(f.parent.id,result.childId);
  const [settled]=await f.router.decisions(f.parent);assert.equal(settled.status,'settled');assert.equal(settled.settled,true);
  assert.equal(f.owners[0].load().filter(r=>r.status==='settled').length,1);
  assert.equal(JSON.stringify(settled).includes('credential'),false);f.router.close();
});

test('recovered accepted records are unknown snapshots and a late end cannot auto reconcile them',async()=>{
  const original=fixture();const result=await original.router.run(original.parent,original.request(),execution('one'));
  const records=original.owners[0].load();original.router.close();
  const f=fixture({createJournal:()=>{const journal=new CountingJournal();journal.records=structuredClone(records);return journal;}});
  f.router.ensure();const [before]=await f.router.decisions(f.parent);assert.equal(before.status,'unknown');assert.equal(before.accepted,true);assert.equal(before.settled,false);
  f.router.settle(f.parent.id,result.childId);assert.equal((await f.router.decisions(f.parent))[0].status,'unknown');
  await fails(()=>f.router.run(f.parent,f.request(),execution('new')),'RECOVERY_REQUIRED');f.router.close();
});

const terminalEvidence=(parentId='parent',childId='old-child')=>({source:'persisted-turn-end',parentId,childId,startSeq:4,endSeq:9,reason:'completed'});
function recordedAcceptedJournal(status='accepted'){
  const journal=new CountingJournal();const base={decisionId:'old-decision',candidateId:'recorded-candidate',parentId:'parent',policyRevision:'original-revision',modelId:'old-model-alias',provider:'old-provider',model:'old-model',effort:'high',kind:'subagent'};
  journal.append({...base,status:'intent',time:1});journal.append({...base,status,childId:'old-child',time:2});return journal;
}
test('explicit recovery works while disabled, preserves recorded candidate identity and never creates an Agent',async()=>{
  const journal=recordedAcceptedJournal(),original=structuredClone(journal.load());const f=fixture({policy:{enabled:false},createJournal:()=>journal});
  assert.equal(f.router.status().enabled,false);assert.deepEqual(await f.router.decisions(f.parent),[]);assert.equal(f.owners.length,0);
  const result=f.router.reconcile('parent','old-child',terminalEvidence());assert.equal(result.reconciled,true);
  assert.equal(f.owners.length,1);assert.equal(f.owners[0].closes,0);assert.equal(f.starts.length,0);assert.equal(f.router.calls.size,0);
  assert.deepEqual(journal.load().slice(0,2),original);const settled=journal.load()[2];
  for(const field of ['decisionId','candidateId','parentId','policyRevision','modelId','provider','model','effort','kind','childId'])assert.equal(settled[field],original[1][field]);
  assert.equal(settled.status,'settled');assert.equal(f.router.pending(),false);assert.equal(f.router.runtime.ledger.state('parent').active.size,0);
  assert.equal(f.router.runtime.ledger.state('parent').paused,false);
  const [card]=await f.router.decisions(f.parent);assert.equal(card.settled,true);assert.equal(card.unknown,false);
  assert.equal(card.terminalReason,'completed');assert.equal(Object.hasOwn(card,'errorCode'),false);
  assert.equal(f.router.reconcile('parent','old-child',terminalEvidence()).alreadySettled,true);assert.equal(journal.load().length,3);
  await fails(()=>f.router.run(f.parent,f.request(),execution('still-off')),'ROUTER_DISABLED');f.router.close();assert.equal(journal.closes,1);
});
test('malformed saved settings block new calls but do not strand an open recovery journal', async () => {
  const journal = recordedAcceptedJournal(), f = fixture({ createJournal: () => journal });
  const runtime = f.router.ensure(), input = f.request();
  f.setReadError(Object.assign(new Error('Invalid saved pool'), { code: 'INVALID_CONFIG' }));
  await fails(() => f.router.run(f.parent, input, execution('blocked')), 'INVALID_CONFIG');
  assert.equal(f.router.reconcile('parent', 'old-child', terminalEvidence()).reconciled, true);
  assert.equal(f.router.runtime, runtime); assert.equal(f.router.pending(), false);
  assert.deepEqual(journal.load().map(row => row.status), ['intent', 'accepted', 'settled']);
  assert.equal(f.owners.length, 1); assert.equal(f.starts.length, 0);
  f.router.close(); assert.equal(journal.closes, 1);
});
const failedEvidence={...terminalEvidence(),reason:'error',errorCode:'TRANSPORT'};
test('one failure settlement restores switching and routed work after replay without rerunning the failed task',async()=>{
  const journal=recordedAcceptedJournal(),before=journal.load(),f=fixture({createJournal:()=>journal,now:()=>3});
  f.router.ensure();assert.equal(f.router.status().switchingBlocked,true);
  assert.throws(()=>f.router.validateUpdate(f.candidate(switchToB)),{code:'CONFIG_BUSY'});
  await fails(()=>f.router.run(f.parent,f.request(),execution('blocked')),'RECOVERY_REQUIRED');
  const settle=()=>f.router.reconcile('parent','old-child',{...failedEvidence,message:'PRIVATE_FAILURE'},'TRANSPORT');
  const {settlement}=settle();
  assert.deepEqual(settlement,{source:'persisted-turn-end',startSeq:4,endSeq:9,reason:'error',errorCode:'TRANSPORT'});
  assert.deepEqual(journal.load(),[...before,{...before[1],status:'settled',time:3,settlement}]);
  assert.equal(settle().alreadySettled,true);assert.equal(journal.load().length,3);assert.equal(f.starts.length,0);
  assert.equal(f.router.status().switchingBlocked,false);assert.equal(f.router.runtime.ledger.isPaused('parent'),false);
  f.router.validateUpdate(f.candidate(switchToB));f.replace(switchToB);
  const result=await f.router.run(f.parent,f.request('b'),execution('new-after-recovery'));
  assert.equal(f.starts.length,1);assert.equal(result.selected.model,'model-b');
  assert.equal(f.router.status().activeRevision,f.router.status().configuredRevision);
  const [,old]=await f.router.decisions(f.parent);
  assert.equal(old.terminalReason,'error');assert.equal(old.errorCode,'TRANSPORT');assert.equal(old.unknown,false);
  f.router.settle('parent',result.childId);f.router.close();
});
test('runtime independently requires the matching error opt-in and a unique accepted decision',()=>{
  const journal=recordedAcceptedJournal(),before=journal.load(),f=fixture({createJournal:()=>journal});
  for(const [evidence,code] of [[failedEvidence,undefined],[failedEvidence,'OTHER'],[terminalEvidence(),'TRANSPORT'],
    [{...failedEvidence,reason:'completed'},'TRANSPORT'],[{...failedEvidence,reason:'interrupted'},'TRANSPORT'],
    [{...failedEvidence,errorCode:undefined},undefined],[{...failedEvidence,errorCode:'unsafe text'},'unsafe text'],
    [{...failedEvidence,childId:'different'},'TRANSPORT'],[{...failedEvidence,parentId:'foreign'},'TRANSPORT']]){
    assert.throws(()=>f.router.reconcile('parent','old-child',evidence,code),{code:'RECONCILIATION_EVIDENCE'});
  }
  assert.deepEqual(journal.load(),before);assert.equal(f.router.pending(),true);f.router.close();
  for(const variant of ['unknown','intent','duplicate']){
    const j=recordedAcceptedJournal(),[intent,accepted]=j.load();
    if(variant==='unknown')j.append({...accepted,status:'unknown'});
    if(variant==='intent')j.records=[intent];
    if(variant==='duplicate')for(const row of [intent,accepted])j.append({...row,decisionId:'second'});
    const original=j.load(),g=fixture({createJournal:()=>j});
    assert.throws(()=>g.router.reconcile('parent','old-child',failedEvidence,'TRANSPORT'),{code:variant==='unknown'?'RECOVERY_REQUIRED':'RECONCILIATION_SCOPE'});
    assert.deepEqual(j.load(),original);assert.equal(g.router.status().switchingBlocked,true);assert.equal(g.starts.length,0);g.router.close();
  }
});
test('settling a failure never clears a separate unknown creation or unblocks its parent',()=>{
  const journal=recordedAcceptedJournal(),[intent]=journal.load();
  for(const status of ['intent','unknown'])journal.append({...intent,decisionId:'lost',status});
  const f=fixture({createJournal:()=>journal});
  f.router.reconcile('parent','old-child',failedEvidence,'TRANSPORT');
  assert.deepEqual([...f.router.runtime.recovered],['lost']);assert.equal(f.router.runtime.ledger.isPaused('parent'),true);
  assert.equal(f.router.status().switchingBlocked,true);assert.equal(f.starts.length,0);f.router.close();
});
test('unknown recovery cannot clear history, parent pause or journal ownership even while disabled',async()=>{
  const journal=recordedAcceptedJournal('unknown'),before=structuredClone(journal.load());const f=fixture({policy:{enabled:false},createJournal:()=>journal});
  assert.throws(()=>f.router.reconcile('parent','old-child',terminalEvidence()),{code:'RECOVERY_REQUIRED'});
  assert.deepEqual(journal.load(),before);assert.equal(f.router.pending(),true);assert.equal(f.router.runtime.ledger.state('parent').paused,true);assert.equal(journal.closes,0);
  assert.throws(()=>f.router.validateUpdate(f.candidate({enabled:true})),{code:'CONFIG_BUSY'});
  assert.equal(f.starts.length,0);f.router.close();assert.equal(journal.closes,1);
});
test('reconciliation evidence and cross-parent failures never append or release the audit owner',()=>{
  for(const evidence of [undefined,terminalEvidence('foreign'),{...terminalEvidence(),source:'inactive'}, {...terminalEvidence(),startSeq:9,endSeq:4}]){
    const journal=recordedAcceptedJournal(),before=structuredClone(journal.load());const f=fixture({policy:{enabled:false},createJournal:()=>journal});
    assert.throws(()=>f.router.reconcile('parent','old-child',evidence),{code:'RECONCILIATION_EVIDENCE'});
    assert.deepEqual(journal.load(),before);assert.equal(journal.closes,0);assert.equal(f.router.runtime.ledger.state('parent').paused,true);assert.equal(f.starts.length,0);f.router.close();
  }
  const journal=recordedAcceptedJournal(),f=fixture({policy:{enabled:false},createJournal:()=>journal});
  assert.throws(()=>f.router.reconcile('foreign','old-child',terminalEvidence('foreign')),{code:'RECONCILIATION_SCOPE'});assert.equal(journal.closes,0);assert.equal(journal.load().length,2);f.router.close();
});
test('ambiguous recovery writes keep ownership and pause without repeating mutation',()=>{
  const journal=recordedAcceptedJournal();const append=journal.append.bind(journal);let attempted=0;
  journal.append=record=>{if(record.status==='settled'){attempted++;throw Object.assign(Error('fsync failure'),{code:'AUDIT_IO'});}append(record);};
  const f=fixture({policy:{enabled:false},createJournal:()=>journal});
  assert.throws(()=>f.router.reconcile('parent','old-child',terminalEvidence()),{code:'AUDIT_IO'});
  assert.equal(journal.closes,0);assert.equal(f.router.pending(),true);assert.equal(f.router.runtime.ledger.state('parent').paused,true);
  assert.throws(()=>f.router.reconcile('parent','old-child',terminalEvidence()),{code:'RECOVERY_REQUIRED'});assert.equal(attempted,1);assert.equal(journal.load().length,2);assert.equal(f.starts.length,0);
  f.router.close();assert.equal(journal.closes,1);
});
