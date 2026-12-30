import test from 'node:test';
import assert from 'node:assert/strict';
import { compilePluginConfig, configuredTargets } from '../src/config.js';
import { singlePool, target } from './pool-fixture.js';
import { SessionConfig, sessionConfigParameters } from '../src/session-config.js';
import { SettingsReviews, invokeReviewRemote, parseReviewRequest } from '../src/settings-review.js';

const code = { provider: 'p', model: 'code' };
const low = target('code', 'low'), high = target('code', 'high'), plain = target('plain');
const pool = () => ({ targets: [low, { ...high, enabled: false }], preference: 'balanced' });
const fixture = () => {
  const sets = singlePool({ enabled: true, limits: { maxActivePerModel: 3 }, targets: [low, plain],
    capabilities: [{ ...code, description: 'Original note' }] }, 'First');
  return { ...sets, activeConfigId: 'work', configs: [...sets.configs, { id: 'work', name: 'Work', pool: pool() }] };
};
const create = (ids = ['work']) => ({ create_pool: { id: 'copy', name: 'Copy', source_ids: ids } });
const compile = ui => compilePluginConfig({ ui }).policy;

function harness(ui = fixture(), options = {}) {
  const agent = {id:'parent'}, calls = [], approvals = [], writes = [];
  const state = { raw: structuredClone(ui), revision: 12, decision: 'allowed-once', full: true, efforts: ['low', 'high'] };
  const llm = {
    listProviders: () => [{ id: 'p' }], listModels: () => [{ id: 'code' }, { id: 'plain' }],
    async resolveModelInfo(provider, id) {
      calls.push(id);
      return { provider, id, ...(id === 'code' ? { reasoning: { efforts: state.efforts.map(id => ({ id })) } } : {}) };
    },
    prepareCall() { assert.fail('configuration must not invoke a model'); },
  };
  const settings = {
    describe() { return [{ ns: 'router', applies: 'live', revision: state.revision, schema: { dict: { ui: {} } },
      value: { ui: state.raw }, user: { ui: state.raw } }]; },
    async mutate(ns, ops, revision) {
      assert.equal(ns, 'router'); assert.equal(revision, state.revision);
      assert.deepEqual(ops.map(({ op, path }) => ({ op, path })), [{ op: 'set', path: ['ui'] }]);
      writes.push(structuredClone(ops[0].value));
      state.duringWrite?.(ops[0].value);
      compile(ops[0].value);
      state.raw = structuredClone(ops[0].value); state.revision++;
    },
  };
  const approval = { async request(req) {
    approvals.push(req.reason); state.duringApproval?.(); return state.decision;
  } };
  const tool = new SessionConfig({ llm, assertCaller() {}, getSettings: () => settings, getNamespace: () => 'router',
    readLiveUi: () => state.raw, getApproval: () => state.noApproval ? undefined : approval,
    accessMode: () => state.full ? 'danger-full-access' : 'workspace-write', ...options });
  const run = (args, overrides) => tool.execute(args, { agent, token: Symbol(), callId: 'config-call', ...overrides });
  const preview = args => run({ action: 'preview', ...args });
  const apply = (plan, overrides) => run({ action: 'apply', preview_id: plan.previewId }, overrides);
  return { run, preview, apply, state, calls, approvals, writes, agent, tool };
}

const createActive = { ...create(), activate_preset_id: 'copy', routing_enabled: true };
const allow = () => [low, plain];

test('a profile-wide tendency change needs owner consent and never replaces pool settings', async () => {
  const ui = fixture(), h = harness(ui);
  assert.equal((await h.run({action:'inspect'})).delegationTendency, 'autonomous');
  assert.deepEqual(sessionConfigParameters.delegation_tendency.enum, ['autonomous','conservative','balanced','proactive','independent_review']);
  for (const value of ['economy', '', null, undefined, false]) {
    await assert.rejects(h.preview({delegation_tendency:value}), {code:'INVALID_CONFIG_REQUEST'});
  }
  assert.equal((await h.preview({delegation_tendency:'autonomous'})).state,'no-change');
  const change = {delegation_tendency:'proactive'}, plan = await h.preview(change);
  assert.deepEqual(plan.changes,{delegationTendency:{before:'autonomous',after:'proactive'}});
  assert.equal(plan.requiresUserApproval,true); assert.deepEqual(h.writes,[]);
  h.state.decision='rejected'; await assert.rejects(h.apply(plan),{code:'CONFIG_NOT_APPROVED'});
  assert.deepEqual(h.writes,[]); h.state.decision='allowed-once';
  await h.apply(await h.preview(change));
  assert.deepEqual(h.state.raw,{...ui,delegationTendency:'proactive'}); assert.deepEqual(h.calls,[]);
  assert.equal((await h.run({action:'inspect'})).delegationTendency,'proactive');
  await h.apply(await h.preview({routing_enabled:false})); assert.equal(h.state.raw.delegationTendency,'proactive');
  const combined=await h.preview({...create(),delegation_tendency:'independent_review'});
  assert.equal(combined.changes.createPool.preset.pool.preference,'balanced');
  assert.deepEqual(combined.changes.delegationTendency,{before:'proactive',after:'independent_review'});
});

test('one consent and one CAS create, select and enable a pool without overwriting other pools or re-enabling targets', async () => {
  const ui = fixture();
  ui.enabled = false; ui.activeConfigId = 'pool-1';
  const h = harness(ui, { readAuthorization: allow, verifyRouting(agent, actual) {
    assert.equal(agent, h.agent); assert.deepEqual(actual, h.state.raw); return {state:'active', authorizedCount:1};
  } });
  const plan = await h.preview(createActive);
  assert.equal(plan.requiresUserApproval, true); assert.deepEqual(h.writes, []);
  const expectedCopy = { id: 'copy', name: 'Copy', pool: { ...pool(), experience: false, retentionDays: 90,
    targets: [{ ...low, enabled: true }, { ...high, enabled: false }] } };
  assert.deepEqual(plan.changes.createPool, { sourceIds: ['work'], preset: expectedCopy });
  assert.deepEqual(plan.grants,[{kind:'create',activate:true},{kind:'allow',count:1},
    {kind:'routing',from:ui.activeConfigId,to:'copy',before:false,after:true}]);
  const { before, after } = plan.changes.routing;
  assert.equal(before.id, ui.activeConfigId); assert.equal(before.enabled, false);
  assert.deepEqual(after, {id:'copy',name:'Copy',enabled:true,preference:'balanced',experience:false,retentionDays:90,targets:[low]});
  const saved = await h.apply(plan);
  assert.deepEqual(saved.routing, {state:'active',activePresetId:'copy',enabled:true,authorizedCount:1});
  assert.equal(h.approvals.length, 1); assert.equal(h.writes.length, 1);
  assert.match(h.approvals[0], /当前模型池 pool-1 → copy/);
  assert.doesNotMatch(h.approvals[0], /不切换模型池|未激活|inactive pool/);
  assert.deepEqual(JSON.parse(h.approvals[0].split('\n')[1]), plan.changes);
  assert.deepEqual(h.state.raw, { ...ui, activeConfigId: 'copy', enabled: true, configs: [...ui.configs, expectedCopy] });
  assert.deepEqual(h.calls, ['code','code']); assert.equal(h.state.raw.configs.at(-1).pool.targets.at(-1).enabled, false);
  assert.equal((await h.preview({ activate_preset_id:'copy',routing_enabled:true })).state, 'no-change');
});

test('switches are explicit, validate the final state, and require one-time permission even under Full access', async () => {
  const h = harness(fixture(), { readAuthorization:allow });
  for (const args of [{activate_preset_id:5},{activate_preset_id:''},{routing_enabled:1},{routing_enabled:null},
    { ...createActive, activate_preset_id:'pool-1' },{preset_id:'work',activate_preset_id:'pool-1'}, {routing_enabled:true,confirmed:true}]) {
    await assert.rejects(h.preview(args), {code:'INVALID_CONFIG_REQUEST'});
  }
  await assert.rejects(h.preview({activate_preset_id:'missing'}), {code:'PRESET_NOT_FOUND'});
  await assert.rejects(h.preview({...create([]),activate_preset_id:'copy'}), {code:'INVALID_CONFIG'});
  for (const edit of [{activate_preset_id:'pool-1'},{routing_enabled:false},createActive]) {
    h.state.decision='rejected';
    const plan=await h.preview(edit); assert.equal(plan.requiresUserApproval,true);
    await assert.rejects(h.apply(plan),{code:'CONFIG_NOT_APPROVED'});
    await assert.rejects(h.apply(plan),{code:'CONFIG_PREVIEW_REQUIRED'});
  }
  assert.equal(h.writes.length,0); assert.equal(h.approvals.length,3);
  h.state.decision='allowed-once';
  const plan = await h.preview({activate_preset_id:'pool-1'});
  assert.deepEqual(plan.changes.routing.after.targets,[low,plain]); assert.equal(plan.target.id,'pool-1');
  assert.equal((await h.apply(plan)).routing.state,'unverified');
  await h.apply(await h.preview({routing_enabled:false,pool:{targets:[],preference:'balanced'}}));
  assert.equal(h.state.raw.enabled,false); assert.deepEqual(h.state.raw.configs[0].pool.targets,[]);
  await assert.rejects(h.preview({routing_enabled:true}),{code:'INVALID_CONFIG'});
  await h.apply(await h.preview({routing_enabled:true,activate_preset_id:'work'}));
  assert.equal(h.state.raw.activeConfigId,'work'); assert.equal(h.state.raw.enabled,true);
});

test('activation rechecks all selected combinations against native effort grants and current metadata, but disabling needs neither', async () => {
  let routes = [low];
  const h = harness(fixture(), { readAuthorization:()=>routes, verifyRouting(){ throw Error('private runtime details'); } });
  await assert.rejects(h.preview({activate_preset_id:'pool-1'}),{code:'CONFIG_ROUTE_UNAUTHORIZED'});
  routes = [high]; await assert.rejects(h.preview(createActive),{code:'CONFIG_ROUTE_UNAUTHORIZED'});
  assert.deepEqual(h.calls,[]);
  routes = allow(); h.state.duringApproval=()=>{ routes = [high]; };
  await assert.rejects(h.apply(await h.preview(createActive)),{code:'CONFIG_ROUTE_UNAUTHORIZED'});
  routes = allow(); h.state.duringApproval=()=>{ h.state.efforts=['high']; };
  await assert.rejects(h.apply(await h.preview(createActive)),{code:'CONFIG_EFFORT_UNAVAILABLE'});
  assert.deepEqual(h.writes,[]); h.calls.length=0; routes=[];
  const receipt=await h.apply(await h.preview({routing_enabled:false}));
  assert.deepEqual(h.calls,[]); assert.equal(receipt.state,'saved'); assert.equal(receipt.routing.state,'unverified');
  assert.doesNotMatch(JSON.stringify(receipt),/private/);
});

function ownerSetup() {
  const reviews = new SettingsReviews();
  const h = harness(fixture(), { reviews, readAuthorization:allow, verifyRouting:()=>({state:'active'}) });
  const ctx = { agents:{get:id=>id === 'parent' ? h.agent : undefined}, invocation:{peer:{principal:{kind:'owner'}}} };
  const service = {ctx, settingsReviews:reviews, assertRoot:agent=>assert.equal(agent,h.agent),
    catalogRemoteError: class RemoteError extends Error {constructor(code,message){super(message);this.code=code;}}};
  const rpc = (request, signal) => invokeReviewRemote(service,request,signal);
  const open = async () => {
    const plan = await h.preview(createActive), stop = new AbortController();
    const address = {sessionId:h.agent.id, callId:'config-call', previewId:plan.previewId};
    const result = h.run({action:'review',preview_id:plan.previewId},{signal:stop.signal});
    const form = await rpc({...address, action:'peek'});
    assert.equal(form.state,'ready'); assert.deepEqual(form.preview,plan); assert.ok(form.formKey);
    assert.equal(plan.reviewMaxSeconds,300);assert.equal(plan.expiresInSeconds,900);
    assert.ok(form.remainingMs>0 && form.remainingMs<=300000);
    assert.ok(!JSON.stringify(plan).includes(form.formKey));
    return {plan,address,form,result,stop,submit:(action,signal)=>rpc({...address,action,formKey:form.formKey},signal)};
  };
  return { ...h, ctx, service, rpc, open };
}

test('review stages an immutable owner form only; neither a tool parameter nor a different principal, session, call or nonce can submit', async t => {
  const h=ownerSetup(); t.after(()=>h.tool.close());
  const {plan,address,form,submit,result}=await h.open();
  const save={...address,action:'save',formKey:form.formKey};
  await assert.rejects(h.apply(plan),{code:'CONFIG_PREVIEW_REQUIRED'});
  for (const patch of [{approved:true},{confirmed:true},{formKey:form.formKey},{save:true}]) {
    await assert.rejects(h.run({action:'review',preview_id:plan.previewId,...patch}),{code:'INVALID_CONFIG_REQUEST'});
  }
  for (const patch of [{formKey:undefined},{action:'apply'},{action:'peek'},{ui:fixture()},{approved:true},{action:'review'}]) {
    assert.throws(()=>parseReviewRequest({...save,...patch}));
  }
  for (const invocation of [undefined,{peer:{principal:{kind:'guest'}}}]) {
    h.ctx.invocation=invocation;
    await assert.rejects(h.rpc({...address,action:'peek'}),{code:'gateway/forbidden'});
    await assert.rejects(submit('save'),{code:'gateway/forbidden'});
  }
  h.ctx.invocation={peer:{principal:{kind:'owner'}}};
  for(const patch of [{sessionId:'other'},{callId:'other'},{previewId:form.formKey},{formKey:plan.previewId}]) {
    assert.deepEqual(await h.rpc({...save,...patch}),{state:'unavailable'});
  }
  assert.deepEqual(h.writes,[]); assert.deepEqual(h.approvals,[]);
  plan.changes.createPool.preset.pool.targets.length=0; form.preview.changes.routing.after.id='other';
  const first=submit('save'), second=submit('save');
  assert.deepEqual(await second,{state:'unavailable'});
  const saved=await first;
  assert.equal(saved.state,'saved');assert.equal(saved.action,'review');assert.deepEqual(await result,saved);
  assert.deepEqual(configuredTargets(compile(h.state.raw)),[low]); assert.equal(h.state.raw.activeConfigId,'copy');
  assert.equal(h.writes.length,1);assert.deepEqual(await submit('save'),{state:'unavailable'});
  assert.doesNotMatch(JSON.stringify(saved),/formKey/);
});

test('rejection, expiry, cancellation, unload, supersession and stale documents cannot be replayed as owner saves',async t=>{
  for (const reason of ['cancel','expired','stop','unload','supersede','stale','busy','lost']) {
    const h=ownerSetup(); t.after(()=>h.tool.close());
    let now=1000; h.tool.now=()=>now;
    const {submit,stop,result}=await h.open();
    if(reason==='cancel')await submit('cancel');
    if(reason==='expired'){now+=901000;await submit('save');}
    if(reason==='stop')stop.abort();
    if(reason==='unload')h.tool.close();
    if(reason==='supersede')await h.preview({routing_enabled:false});
    if(reason==='stale'){h.state.revision++;await submit('save');}
    if(reason==='busy'||reason==='lost'){
      h.state.duringWrite=()=>{throw Object.assign(Error('sensitive'),{code:reason==='busy'?'CONFIG_BUSY':'UNKNOWN'});};
      await submit('save');
    }
    const receipt=await result;
    assert.equal(receipt.state,({supersede:'superseded',stale:'not-saved',expired:'not-saved',busy:'not-saved',lost:'unverified'})[reason]??'cancelled',reason);
    assert.doesNotMatch(JSON.stringify(receipt),/sensitive|formKey/);
    assert.deepEqual(await submit('save'),{state:'unavailable'}); assert.deepEqual(h.state.raw,fixture());
    assert.equal(h.writes.length,['busy','lost'].includes(reason)?1:0);
  }
});

test('owner submission revalidates pending authorization and session identity after metadata resolution',async t=>{
  const h=ownerSetup(); t.after(()=>h.tool.close());
  const a=await h.open(); h.tool.readAuthorization=()=>[];
  assert.equal((await a.submit('save')).code,'CONFIG_ROUTE_UNAUTHORIZED');assert.equal((await a.result).state,'not-saved');
  h.tool.readAuthorization=allow;
  const b=await h.open();
  h.tool.llm.resolveModelInfo=async(provider,id)=>{h.ctx.invocation=undefined;return {provider,id,reasoning:{efforts:[{id:'low'}]}};};
  assert.notEqual((await b.submit('save')).state,'saved'); assert.notEqual((await b.result).state,'saved');
  assert.deepEqual(h.writes,[]);
});

test('v8 inspect and in-scope preview/apply preserve unrelated raw settings without catalog lookups', async () => {
  const h = harness(), original = fixture();
  const inspected = await h.run({ action: 'inspect' });
  assert.equal(inspected.schemaVersion, 8); assert.deepEqual(inspected.preset.pool, pool());
  assert.deepEqual(sessionConfigParameters.pool.properties.preference.enum, ['balanced', 'quality', 'economy', 'custom']);
  assert.equal(sessionConfigParameters.create_pool.properties.source_ids.required, true);
  const normalized = compile(original).pool;
  assert.equal((await h.preview({ pool: normalized })).state, 'no-change');
  const request = { ...pool(), preference: 'economy', instruction: 'Prefer inexpensive choices' };
  request.targets[0] = { ...low, billing: 'api', cost: 'low', pricing: { currency: 'USD', input: 1, output: 2 } };
  const expected = structuredClone(request), plan = await h.preview({ pool: request });
  assert.equal(plan.state, 'not-saved'); assert.equal(plan.requiresUserApproval, undefined);
  assert.deepEqual(plan.changes.pool.preference, { before: 'balanced', after: 'economy' });
  assert.deepEqual(h.state.raw, original);
  request.targets[0].pricing.input = 99; plan.changes.pool.preference.after = 'quality';
  await assert.rejects(h.apply(plan, { agent: {} }), { code: 'CONFIG_PREVIEW_REQUIRED' });
  const saved = await h.apply(plan);
  assert.equal(saved.revision, 13); assert.equal(saved.state, 'saved');
  assert.equal(h.writes.length, 1); assert.deepEqual(h.calls, []); assert.deepEqual(h.approvals, []);
  assert.deepEqual(h.state.raw, { ...original, configs: [original.configs[0], { ...original.configs[1], pool: expected }] });
  await assert.rejects(h.apply(plan), { code: 'CONFIG_PREVIEW_REQUIRED' });
});

test('new or re-enabled triples, experience opt-in and longer retention cannot bypass user consent with Full access', async () => {
  for (const replacement of [
    { ...pool(), targets: [low, high] }, { ...pool(), targets: [...pool().targets, plain] },
    { ...pool(), experience: true }, { ...pool(), retentionDays: 91 },
  ]) {
    const h = harness();
    const plan = await h.preview({ pool: replacement });
    assert.equal(plan.requiresUserApproval, true);
    h.state.decision = 'rejected';
    await assert.rejects(h.run({ action: 'apply', preview_id: plan.previewId, confirmed: true }), { code: 'INVALID_CONFIG_REQUEST' });
    await assert.rejects(h.apply(plan), { code: 'CONFIG_NOT_APPROVED' });
    await assert.rejects(h.apply(plan), { code: 'CONFIG_PREVIEW_REQUIRED' });
    assert.equal(h.approvals.length, 1); assert.deepEqual(h.writes, []);
    assert.deepEqual(JSON.parse(h.approvals[0].split('\n')[1]), plan.changes);
    h.state.noApproval = true;
    await assert.rejects(h.apply(await h.preview({ pool: replacement })), { code: 'CONFIG_APPROVAL_UNAVAILABLE' });
    assert.deepEqual(h.state.raw, fixture());
    h.state.noApproval = false; h.state.decision = 'allowed-once';
    assert.equal((await h.apply(await h.preview({ pool: replacement }))).state, 'saved');
    assert.deepEqual(h.state.raw.configs[1].pool, replacement);
    assert.equal(h.approvals.length, 2); assert.equal(h.writes.length, 1);
  }
});

test('pool changes recheck only new enabled routes; no disabled model probes or implicit activation', async () => {
  const h = harness();
  const disabled = { provider: 'missing', model: 'offline', effort: null, enabled: false };
  const dormant = { ...pool(), targets: [low, disabled] };
  await h.apply(await h.preview({ pool: dormant }));
  assert.deepEqual(h.calls, []); assert.deepEqual(h.approvals, []);
  await assert.rejects(h.preview({ pool: { ...pool(), targets: [low, { ...disabled, enabled: true }] } }), { code: 'CONFIG_ROUTE_UNAVAILABLE' });
  const plan = await h.preview({ pool: { ...pool(), targets: [low, high] } });
  h.state.duringApproval = () => { h.state.efforts = ['low']; };
  await assert.rejects(h.apply(plan), { code: 'CONFIG_EFFORT_UNAVAILABLE' });
  assert.deepEqual(h.calls, ['code', 'code']); assert.equal(h.writes.length, 1);
  assert.deepEqual(configuredTargets(compile(h.state.raw)), [low]);
  await assert.rejects(h.preview({ pool: { ...pool(), targets: [disabled] } }), { code: 'INVALID_CONFIG' });
});

test('resetting omitted fields to broader defaults is an explicit grant, even on an inactive pool', async () => {
  const ui = fixture(); ui.activeConfigId = 'pool-1'; ui.configs[1].pool.retentionDays = 7;
  const h = harness(ui); h.state.decision = 'rejected';
  const compact = await h.preview({ preset_id: 'work', pool: pool() });
  assert.equal(compact.requiresUserApproval, true);
  assert.deepEqual(compact.grants,[{kind:'retention',before:7,after:90}]);
  await assert.rejects(h.apply(compact), { code: 'CONFIG_NOT_APPROVED' });
  assert.match(h.approvals[0], /7 天.*90 天/);
  const enable = await h.preview({ preset_id: 'work', pool: { ...pool(), targets: [low, high], retentionDays: 7 } });
  await assert.rejects(h.apply(enable), { code: 'CONFIG_NOT_APPROVED' });
  assert.match(h.approvals[1], /解禁 1 个/);
  assert.deepEqual(h.state.raw, ui); assert.deepEqual(h.writes, []);
});

test('multi-source create-and-activate requests fail before catalog, authorization, approval or writes', async () => {
  const ui = fixture();
  const rejectProbe = () => assert.fail('invalid request attempted a catalog or authorization check');
  const h = harness(ui, { llm: { listProviders: rejectProbe, listModels: rejectProbe, resolveModelInfo: rejectProbe, prepareCall: rejectProbe },
    readAuthorization: rejectProbe });
  for (const ids of [['work', 'pool-1'], ['pool-1', 'work'], ['work', 'work'], ['work', 'missing'], ['missing', 'work']]) {
    await assert.rejects(h.preview({ ...createActive, ...create(ids) }), { code: 'INVALID_CONFIG_REQUEST' });
  }
  assert.deepEqual(h.calls, []); assert.deepEqual(h.approvals, []); assert.deepEqual(h.writes, []);
  assert.deepEqual(h.state.raw, ui); assert.equal(h.state.revision, 12);
});

test('approved single-source copies preserve originals, source settings and the active policy', async () => {
  const ui = fixture();
  ui.configs[0].pool.targets.push(high);
  const source = ui.configs[1].pool;
  Object.assign(source, { preference: 'custom', instruction: 'Prefer precise reviews', experience: true, retentionDays: 42 });
  source.targets[0] = { ...low, billing: 'api', cost: 'low', note: 'Reviews',
    pricing: { currency: 'USD', input: 0, output: 2, cacheRead: 0.01, cacheWrite: 1 } };
  const copy = { id: 'copy', name: 'Copy', pool: { ...source, targets: source.targets.map(row => ({ enabled: true, ...row })) } };
  const h = harness(ui), preview = await h.preview(create());
  assert.deepEqual(h.state.raw, ui); assert.equal(preview.requiresUserApproval, true);
  assert.deepEqual(preview.changes.createPool, { sourceIds: ['work'], preset: copy });
  h.state.decision = 'denied';
  await assert.rejects(h.apply(preview), { code: 'CONFIG_NOT_APPROVED' });
  await assert.rejects(h.apply(preview), { code: 'CONFIG_PREVIEW_REQUIRED' });
  assert.deepEqual(h.writes, []); assert.deepEqual(h.state.raw, ui);
  h.state.decision = 'allowed-once';
  const plan = await h.preview(create());
  plan.changes.createPool.sourceIds[0] = 'pool-1';
  plan.changes.createPool.preset.pool.targets[0].pricing.input = 99;
  const saved = await h.apply(plan);
  assert.equal(saved.state, 'saved'); assert.deepEqual(saved.target, { id: 'copy', name: 'Copy' });
  assert.deepEqual(JSON.parse(h.approvals[1].split('\n')[1]).createPool, { sourceIds: ['work'], preset: copy });
  assert.deepEqual(h.calls, ['code', 'code', 'code']);
  assert.deepEqual(h.state.raw, { ...ui, configs: [...ui.configs, copy] });
  assert.deepEqual(compile(h.state.raw), compile(ui)); assert.equal(h.writes.length, 1);
});

test('blank pool creation is inactive and still gated; strict request fields prevent forged consent', async () => {
  const h = harness();
  for (const args of [
    { pool: pool(), roles: [] }, { roles: [] }, { default_model: null }, { pool: pool(), manual_models: [] },
    { ...create(), preset_id: 'work' }, { ...create(), pool: pool() }, { ...create(), enabled: true },
    { create_pool: { ...create().create_pool, active: true } }, { create_pool: { ...create().create_pool, source_ids: null } },
    { create_pool: { id: 'copy', name: 'Copy' } }, { create_pool: { ...create().create_pool, source_ids: 'work' } },
    { pool: pool(), activeConfigId: 'work' }, { pool: pool(), approved: true },
  ]) await assert.rejects(h.preview(args), { code: 'INVALID_CONFIG_REQUEST' });
  for (const args of [create(['MISSING']), { create_pool: { ...create().create_pool, id: 'pool-1' } },
    { create_pool: { ...create().create_pool, name: ' first ' } }, { pool: { targets: [plain] } },
  ]) await assert.rejects(h.preview(args), { code: 'INVALID_CONFIG' });
  const plan = await h.preview(create([]));
  assert.equal(plan.requiresUserApproval, true); assert.deepEqual(h.writes, []);
  const copy = { id: 'copy', name: 'Copy', pool: { preference: 'balanced', experience: false, retentionDays: 90, targets: [] } };
  assert.deepEqual(plan.changes.createPool, { sourceIds: [], preset: copy });
  assert.deepEqual(h.state.raw, fixture()); assert.deepEqual(h.approvals, []);
  await h.apply(plan);
  assert.equal(h.approvals.length, 1); assert.deepEqual(h.calls, []);
  const ui = fixture();
  assert.deepEqual(h.state.raw, { ...ui, configs: [...ui.configs, copy] });
});

test('capability previews update only selected layers and list active uses without probing', async () => {
  const h = harness(); h.state.full = false;
  const query = { action: 'inspect', capability_provider: 'p', capability_model: 'code' };
  const original = (await h.run(query)).capability;
  const update = { ...code, generated: 'Code review', basis: 'Published metadata' };
  const plan = await h.preview({ capabilities: [update] });
  assert.deepEqual(plan.affectedPresets.map(row => row.id), ['pool-1', 'work']);
  const diff = plan.changes.capabilities[0];
  assert.equal(diff.before, 'Original note'); assert.equal(diff.after, diff.before);
  assert.deepEqual(diff.generated, { before: null, after: update.generated, present: { before: false, after: true } });
  assert.equal(diff.basis.after, update.basis);
  await h.apply(plan);
  assert.deepEqual(JSON.parse(h.approvals[0].split('\n')[1]), plan.changes);
  assert.deepEqual((await h.run(query)).capability, { ...original, ...update });
  const clear = await h.preview({ capabilities: [{ ...code, description: '' }] });
  await h.apply(clear);
  assert.deepEqual((await h.run(query)).capability, { ...original, ...update, description: '' });
  assert.deepEqual(compile(h.state.raw).capabilities, [{ ...update, description: '' }]);
  assert.equal((await h.preview({ capabilities: [update] })).state, 'no-change');
  assert.equal((await h.preview({ capabilities: [{ provider: 'p', model: 'unused', generated: '' }] })).state, 'no-change');
  const newNote = await h.preview({ capabilities: [{ provider: 'p', model: 'plain', generated: 'Inactive note' }] });
  assert.deepEqual(newNote.affectedPresets.map(row => row.id), ['pool-1']);
  await h.apply(newNote);
  assert.ok(!JSON.stringify(compile(h.state.raw)).includes('Inactive note'));
  assert.deepEqual(h.calls, []);
  await assert.rejects(h.preview({ capabilities: [{ ...update, sources: [] }] }), { code: 'INVALID_CONFIG' });
});

test('copy plus capability changes include the new pool in the approval impact and retain handwritten notes', async () => {
  const h = harness();
  const plan = await h.preview({ ...create(), capabilities: [{ ...code, generated: 'Model summary' }] });
  assert.deepEqual(plan.affectedPresets.map(row => row.id), ['pool-1', 'work', 'copy']);
  assert.deepEqual((await h.apply(plan)).affectedPresets, plan.affectedPresets);
  assert.deepEqual(h.state.raw.capabilities[0], { ...fixture().capabilities[0], generated: 'Model summary' });
});

test('hostile nested inputs never invoke getters; stale approval, superseded and tampered receipts fail closed', async () => {
  const h = harness();
  const accessor = { enumerable: true, get() { assert.fail('untrusted getter executed'); } };
  for (const args of [
    { pool: Object.defineProperty(pool(), 'targets', accessor) },
    { create_pool: Object.defineProperty(create().create_pool, 'id', accessor) },
    { capabilities: [Object.defineProperty({ ...code }, 'generated', accessor)] },
  ]) await assert.rejects(h.preview(args), { code: 'INVALID_CONFIG' });
  const stale = await h.preview(create());
  const current = await h.preview(create());
  await assert.rejects(h.apply(stale), { code: 'CONFIG_PREVIEW_REQUIRED' });
  h.state.duringApproval = () => { h.state.revision++; };
  await assert.rejects(h.apply(current), { code: 'CONFIG_PREVIEW_STALE' });
  assert.deepEqual(h.writes, []);
  h.state.duringApproval = undefined;
  h.state.duringWrite = value => { value.activeConfigId = 'copy'; };
  const plan = await h.preview(create());
  await assert.rejects(h.apply(plan), { code: 'CONFIG_SAVE_UNVERIFIED' });
  await assert.rejects(h.apply(plan), { code: 'CONFIG_PREVIEW_REQUIRED' });
  assert.equal(h.writes.length, 1); assert.equal(h.writes[0].activeConfigId, 'work');
});

test('compact changes to large pools disclose metadata changes as well as target order', async () => {
  const ui = fixture();
  const targets = Array.from({ length: 160 }, (_, i) => ({ ...low, model: `code-${i}`, note: 'x'.repeat(100) }));
  ui.configs[1].pool.targets = targets;
  const h = harness(ui); h.state.full = false;
  const reordered = structuredClone(targets).reverse(); reordered[1].note = 'New note';
  const plan = await h.preview({ pool: { ...pool(), targets: reordered } });
  const delta = plan.changes.pool.targets;
  assert.deepEqual(delta.removed, [{ index: 158, target: targets[158] }]);
  assert.deepEqual(delta.added, [{ index: 1, target: reordered[1] }]);
  const restored = delta.retainedInOrderByOriginalIndex.map(i => targets[i]);
  for (const { index, target } of delta.added) restored.splice(index, 0, target);
  assert.deepEqual(restored, reordered);
  await h.apply(plan);
  assert.deepEqual(h.state.raw.configs[1].pool.targets, reordered); assert.deepEqual(h.calls, []);
});
