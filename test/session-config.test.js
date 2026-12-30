import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionConfig, sessionConfigParameters } from '../src/session-config.js';
import { compilePluginConfig } from '../src/config.js';
import { singlePool, target } from './pool-fixture.js';

const before = target('m', 'low'), newTarget = target('reasoner', 'high', 'q'), nonReasoning = target('plain');
const pool = (...targets) => ({ targets, preference: 'balanced' });
const fixture = () => {
  const sets = singlePool({ enabled: true, limits: { maxActivePerModel: 2 }, targets: [before] }, 'Active');
  sets.configs.push({ id: 'other', name: 'Other', pool: pool(nonReasoning) });
  return sets;
};
const preview = (item = newTarget, extra) => ({ action: 'preview', pool: pool(item), ...extra });
const editNote = () => preview({ ...before, note: 'New scope' });
const note = ({ provider, model }, description) => ({ provider, model, description });
const apply = plan => ({ action: 'apply', preview_id: plan.previewId });

function harness(raw = fixture()) {
  const calls = [], agent = {}, copies = structuredClone(raw);
  const state = { raw: copies, live: structuredClone(raw), revision: 7, time: 10_000, approval: 'allowed-once', effort: 'high', metadataFailure: false };
  const modify = (value) => { state.raw = structuredClone(value); state.live = structuredClone(value); state.revision++; };
  const llm = {
    listProviders: () => [{ id: 'p', name: 'Provider P' }, { id: 'q', name: 'Provider Q' }],
    listModels: provider => provider === 'p' ? [{ id: 'm' }, { id: 'plain' }] : [{ id: 'reasoner' }],
    async resolveModelInfo(provider, id) {
      calls.push(['metadata', provider, id]);
      if (state.metadataFailure && provider === 'q') throw Error('secret account data');
      return { provider, id, ...(id === 'plain' ? {} : { reasoning: { efforts: [{ id: provider === 'q' ? state.effort : 'low' }] } }) };
    },
    prepareCall() { assert.fail('configuration must not invoke a model'); },
  };
  const settings = {
    describe(options) {
      assert.deepEqual(options, { redactSecrets: true });
      return [{ ns: 'delegation-router', revision: state.revision, value: { ui: structuredClone(state.raw) },
        ...(state.user === undefined ? {} : { user: structuredClone(state.user) }), applies: 'live', schema: { dict: { ui: {} } } }];
    },
    async mutate(ns, ops, expectedRevision) {
      calls.push(['write', ns, ops, expectedRevision]);
      assert.equal(ns, 'delegation-router');
      if (state.write) return state.write(ops);
      assert.equal(expectedRevision, state.revision);
      assert.deepEqual(ops.map(({ op, path }) => ({ op, path })), [{ op: 'set', path: ['ui'] }]);
      compilePluginConfig({ ui: ops[0].value });
      modify(ops[0].value);
    },
  };
  const approval = { async request(req) { calls.push(['approval', req]); return typeof state.approval === 'function' ? state.approval(req) : state.approval; } };
  const tool = new SessionConfig({ llm, getSettings: () => state.noSettings ? undefined : settings,
    getApproval: () => state.noApproval ? undefined : approval, getNamespace: () => 'delegation-router', readLiveUi: () => state.live,
    assertCaller: exec => { if (!exec?.agent || exec.agent.forbidden) throw Error('not a root caller'); }, now: () => state.time });
  const execute = (args, options) => tool.execute(args, { agent, callId: 'call-one', token: Symbol(), signal: new AbortController().signal, ...options });
  const counts = key => calls.filter(([kind]) => kind === key).length;
  return { tool, state, calls, modify, execute, counts, llm };
}

test('full access saves once without a prompt, still requires native execution and rejects a downgrade', async () => {
  const h = harness(); h.state.noApproval = true;
  h.tool.accessMode = () => 'danger-full-access';
  const plan = async () => apply(await h.execute(editNote()));
  await assert.rejects(h.execute(await plan(), { token: undefined }), {code:'CONFIG_APPROVAL_UNAVAILABLE'});
  let first = true;
  h.tool.accessMode = () => { if (first) { first = false; return 'danger-full-access'; } return 'workspace-write'; };
  await assert.rejects(h.execute(await plan()), {code:'CONFIG_NOT_APPROVED'});
  assert.equal(h.counts('write'), 0);
  h.tool.accessMode = () => 'danger-full-access';
  const request = await plan();
  assert.equal((await h.execute(request)).state, 'saved');
  await assert.rejects(h.execute(request), {code:'CONFIG_PREVIEW_REQUIRED'});
  assert.equal(h.counts('approval'), 0); assert.equal(h.counts('write'), 1);
});

test('only exact full access avoids approval; refusal stays final', async () => {
  for (const mode of ['workspace-write', 'read-only', 'never', undefined]) {
    const h = harness(); h.tool.accessMode = () => mode; h.state.approval = 'denied';
    const {previewId} = await h.execute(editNote());
    await assert.rejects(h.execute({action:'apply',preview_id:previewId}), {code:'CONFIG_NOT_APPROVED'});
    assert.equal(h.counts('approval'), 1); assert.equal(h.counts('write'), 0);
  }
});

test('fresh service wrappers are accepted but a replaced backing service is not', async () => {
  const h = harness(); let backing = h.tool.getSettings(); const approval = h.tool.getApproval();
  h.tool.identity = value => value?.backing;
  h.tool.getSettings = () => ({...backing, backing});
  h.tool.getApproval = () => ({...approval, backing:approval});
  const plan = async () => ({action:'apply',preview_id:(await h.execute(preview())).previewId});
  const stale = await plan(); backing = {...backing};
  await assert.rejects(h.execute(stale), {code:'CONFIG_PREVIEW_STALE'});
  assert.equal((await h.execute(await plan())).state,'saved');
  assert.equal(h.counts('write'),1);
});

test('a hidden override, including an inactive pool, is never silently replaced by effective data', async () => {
  const h = harness();
  h.state.user = { ui: fixture() };
  h.state.user.ui.configs[1].name = 'Do not overwrite';
  await assert.rejects(h.execute(preview()), {code:'CONFIG_LAYER_MISMATCH'});
  assert.deepEqual(h.calls, []);
  h.state.user = {};
  const plan = await h.execute(preview()); // base only
  h.state.user = { ui: structuredClone(h.state.raw) };
  await assert.rejects(h.execute(apply(plan)), {code:'CONFIG_PREVIEW_STALE'});
  const approved = await h.execute(preview());
  h.state.approval = () => { h.state.live.enabled = false; return 'allowed-once'; };
  await assert.rejects(h.execute(apply(approved)), {code:'CONFIG_LAYER_MISMATCH'});
  assert.equal(h.counts('write'), 0);
});

test('an expired preview is refused after approval or metadata lookup even before the timer runs', async () => {
  for (const phase of ['approval','metadata']) {
    const h = harness();
    const plan = await h.execute(preview());
    if (phase === 'approval') h.state.approval = () => { h.state.time += 900001; return 'allowed-once'; };
    else {
      const resolve = h.llm.resolveModelInfo;
      h.llm.resolveModelInfo = (...args) => { h.state.time += 900001; return resolve(...args); };
    }
    await assert.rejects(h.execute(apply(plan)), {code:'CONFIG_PREVIEW_REQUIRED'});
    assert.equal(h.counts('write'), 0);
  }
});

test('catalog offers all providers without lookup in a stored pool; filtering and null effort are exact', async () => {
  const h = harness();
  const inspected = await h.execute({ action: 'inspect' });
  assert.equal(inspected.activePresetId, 'pool-1'); assert.deepEqual(inspected.preset.pool, pool(before));
  assert.equal(inspected.schemaVersion, 8); assert.equal(inspected.storedSchemaVersion, 8);
  assert.deepEqual(inspected.presets.map(entry => entry.id), ['pool-1', 'other']);
  const catalog = await h.execute({ action: 'catalog' });
  assert.deepEqual(catalog.models.map(({ provider, model }) => [provider, model]), [['p', 'm'], ['p', 'plain'], ['q', 'reasoner']]);
  assert.deepEqual(catalog.models[1].efforts, [{ id: null }]);
  assert.deepEqual((await h.execute({ action: 'catalog', provider: 'q', query: 'REASON' })).models, [catalog.models[2]]);
  assert.equal(h.counts('write'), 0);
  await assert.rejects(h.execute({ action: 'inspect', preset_id: 'POOL-1' }), { code: 'PRESET_NOT_FOUND' });
  await assert.rejects(h.execute({ action: 'catalog' }, { agent: { forbidden: true } }), /not a root/);
});

test('catalog reports provider failures separately and paginates without a hard catalog cap', async () => {
  const h = harness(); h.state.metadataFailure = true;
  const list = h.llm.listModels;
  h.llm.listModels = provider => provider === 'p' ? Array.from({ length: 56 }, (_, index) => ({ id: `model-${index}` })) : list(provider);
  const first = await h.execute({ action: 'catalog' }), second = await h.execute({ action: 'catalog', offset: first.nextOffset });
  assert.equal(first.models.length, 50); assert.equal(first.nextOffset, 50); assert.equal(first.total, 56);
  assert.equal(second.models.length, 6); assert.equal(second.nextOffset, null);
  assert.deepEqual(first.failures.map(failure => failure.id), ['q']); assert.doesNotMatch(JSON.stringify(first), /secret account/);
});

test('save is bound to a same-session preview, one-shot approval and a single revisioned settings write', async () => {
  const h = harness(), baseline = structuredClone(h.state.raw);
  const plan = await h.execute(preview());
  assert.equal(plan.state, 'not-saved'); assert.deepEqual(h.state.raw, baseline); assert.equal(h.counts('approval'), 0);
  assert.deepEqual(plan.target, { id: 'pool-1', name: 'Active' });
  assert.deepEqual(plan.changes, { pool: { targets: { before: [before], after: [newTarget] } } });
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }, { agent: {} }), { code: 'CONFIG_PREVIEW_REQUIRED' });
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId, confirmed: true }), { code: 'INVALID_CONFIG_REQUEST' });
  const receipt = await h.execute({ action: 'apply', preview_id: plan.previewId });
  assert.deepEqual(receipt, { action: 'apply', state: 'saved', target: plan.target, revision: 8 });
  assert.deepEqual(h.state.raw.configs[0].pool, pool(newTarget));
  assert.equal(h.state.raw.activeConfigId, 'pool-1');
  assert.equal(h.state.raw.enabled, baseline.enabled); assert.deepEqual(h.state.raw.limits, baseline.limits);
  assert.deepEqual(h.state.raw.configs[1], baseline.configs[1]);
  assert.deepEqual(h.calls.map(([tag]) => tag), ['metadata', 'approval', 'metadata', 'write']);
  assert.deepEqual(JSON.parse(h.calls[1][1].reason.split('\n')[1]), plan.changes);
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }), { code: 'CONFIG_PREVIEW_REQUIRED' });
});

test('no-change previews never rewrite settings; named inactive writes do not switch active pool', async () => {
  const h = harness();
  const noChange = await h.execute(preview(before));
  assert.equal(noChange.state, 'no-change'); assert.equal(h.counts('write'), 0);
  const plan = await h.execute(preview(newTarget, { preset_id: 'other' }));
  assert.equal(plan.target.id, 'other');
  await h.execute({ action: 'apply', preview_id: plan.previewId });
  assert.equal(h.state.raw.activeConfigId, 'pool-1');
  assert.deepEqual(compilePluginConfig({ ui: h.state.raw }), compilePluginConfig({ ui: fixture() }));
  assert.deepEqual(h.state.raw.configs[1].pool, pool(newTarget));
});

test('inactive text edits preserve raw names and unrelated fields without a catalog probe', async () => {
  const raw = fixture(); raw.configs[1].name = ' Other ';
  raw.configs[1].pool.instruction = 'Old instruction';
  const h = harness(raw);
  h.llm.listProviders = () => assert.fail('metadata-only edits must not require the catalog');
  const inspect = { action: 'inspect', preset_id: 'other' };
  assert.deepEqual((await h.execute(inspect)).preset, { ...raw.configs[1], name: 'Other' });
  const request = preview(nonReasoning, { preset_id: 'other' });
  const plan = await h.execute(request);
  assert.deepEqual(plan.changes, { pool: { instruction: { before: 'Old instruction', after: null, present: { before: true, after: false } } } });
  request.pool.targets.length = 0;
  await h.execute(apply(plan));
  assert.deepEqual(h.state.raw, { ...raw, configs: [raw.configs[0], { ...raw.configs[1], pool: pool(nonReasoning) }] });
  assert.deepEqual(h.calls.map(([tag]) => tag), ['approval', 'write']);
  assert.deepEqual(JSON.parse(h.calls[0][1].reason.split('\n')[1]), plan.changes);
});

test('a newly enabled target revalidates the live catalog even if it exists in another pool', async () => {
  const h = harness(), plan = await h.execute(preview(nonReasoning));
  const resolve = h.llm.resolveModelInfo;
  h.llm.resolveModelInfo = (provider, id) => id === 'plain' ? Promise.reject(Error('unavailable')) : resolve(provider, id);
  await assert.rejects(h.execute(apply(plan)), { code: 'CONFIG_ROUTE_UNAVAILABLE' });
  assert.equal(h.counts('approval'), 1); assert.equal(h.counts('write'), 0);
  assert.deepEqual(h.state.raw.configs[0].pool, pool(before));
});

test('preview rejects removed parameters, incomplete targets and invalid data in inactive pools', async () => {
  const h = harness();
  for (const key of ['candidates', 'default_candidate_id', 'default_model', 'manual_models', 'roles', 'sources', 'migration']) {
    assert.equal(Object.hasOwn(sessionConfigParameters, key), false);
    for (const value of [undefined, null, []]) {
      await assert.rejects(h.execute({ ...preview(), [key]: value }), { code: 'INVALID_CONFIG_REQUEST' });
    }
  }
  for (const request of [{ action: 'preview' }, { action: 'preview', capabilities: null }, { action: 'inspect', roles: [] },
    { action: 'inspect', capability_model: 'm' }, { action: 'inspect', capability_provider: 'p', capability_model: 'm', offset: 1 }]) {
    await assert.rejects(h.execute(request), { code: 'INVALID_CONFIG_REQUEST' });
  }
  const accessor = { action: 'preview' };
  Object.defineProperty(accessor, 'pool', { enumerable: true, get: () => assert.fail('must not run accessors') });
  await assert.rejects(h.execute(accessor), { code: 'INVALID_CONFIG_REQUEST' });
  const descriptor = Object.defineProperty({ ...before }, 'effort', { get: () => assert.fail('must not run accessors') });
  for (const invalid of [pool(descriptor), pool({ provider: 'p', model: 'm' }), pool(before, before), pool({ ...before, candidateId: 'old' }),
    { ...pool(before), roles: [] }, { ...pool(before), defaultModel: before }]) {
    await assert.rejects(h.execute({ action: 'preview', pool: invalid }), { code: 'INVALID_CONFIG' });
  }
  assert.deepEqual(h.calls, []);
  const broken = fixture(); broken.configs[1].pool.targets = [{ provider: 'p', model: 'plain' }];
  const other = harness(broken);
  await assert.rejects(other.execute({ action: 'inspect' }), { code: 'INVALID_CONFIG' });
  await assert.rejects(other.execute(preview()), { code: 'INVALID_CONFIG' });
  assert.deepEqual(other.calls, []); assert.deepEqual(other.state.raw, broken);
});

test('pool previews enforce the UTF-8 approval size and never retry stale or unverified saves', async () => {
  const raw = fixture(), h = harness(raw), request = editNote();
  const oversized = Array.from({ length: 12 }, (_, i) => ({ ...target(`model-${i}`), note: '准'.repeat(500) }));
  await assert.rejects(h.execute({ ...request, pool: pool(...oversized) }), { code: 'CONFIG_PREVIEW_TOO_LARGE' });
  assert.deepEqual(h.calls, []);
  const expired = await h.execute(request); h.state.time += 900_000;
  await assert.rejects(h.execute(apply(expired)), { code: 'CONFIG_PREVIEW_REQUIRED' });
  const stale = await h.execute(request);
  h.state.approval = () => { h.modify({ ...h.state.raw, limits: { maxActivePerModel: 3 } }); return 'allowed-once'; };
  await assert.rejects(h.execute(apply(stale)), { code: 'CONFIG_PREVIEW_STALE' });
  assert.equal(h.counts('write'), 0);
  const unverified = await h.execute(request);
  h.state.approval = 'allowed-once'; h.state.write = () => {};
  await assert.rejects(h.execute(apply(unverified)), { code: 'CONFIG_SAVE_UNVERIFIED' });
  await assert.rejects(h.execute(apply(unverified)), { code: 'CONFIG_PREVIEW_REQUIRED' });
  assert.equal(h.counts('write'), 1); assert.equal(h.counts('metadata'), 0);
  assert.deepEqual(h.state.raw.configs[0].pool, raw.configs[0].pool);
});

test('rejects unadvertised efforts and permits an empty pool only when not routing through it', async () => {
  const h = harness();
  for (const invalid of [preview({ ...newTarget, effort: null }), preview({ ...newTarget, effort: 'invented' }), preview({ ...nonReasoning, effort: 'low' })]) {
    await assert.rejects(h.execute(invalid), { code: 'CONFIG_EFFORT_UNAVAILABLE' });
  }
  await assert.rejects(h.execute(preview({ ...newTarget, provider: 'missing' })), { code: 'CONFIG_ROUTE_UNAVAILABLE' });
  h.state.metadataFailure = true;
  await assert.rejects(h.execute(preview()), err => err.code === 'CONFIG_ROUTE_UNAVAILABLE' && !err.message.includes('secret'));
  await assert.rejects(h.execute({ action: 'preview', pool: pool() }), { code: 'INVALID_CONFIG' });
  const empty = await h.execute({ action: 'preview', pool: pool(), preset_id: 'other' });
  assert.deepEqual(empty.changes.pool.targets, { before: [nonReasoning], after: [] });
  assert.equal(h.counts('approval'), 0); assert.equal(h.counts('write'), 0);
  assert.equal((await h.execute(apply(empty))).state, 'saved');
  assert.deepEqual(h.state.raw.configs[1].pool, pool());
});

test('denial, no answerer, cancellation, unrecognized native decision and expiration never permit writes', async () => {
  for (const decision of ['rejected', 'unavailable', 'cancelled', 'allowed-always', undefined]) {
    const h = harness(), plan = await h.execute(preview()); h.state.approval = decision;
    await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }), { code: 'CONFIG_NOT_APPROVED' });
    assert.equal(h.counts('write'), 0);
  }
  const h = harness(); let plan = await h.execute(preview()); h.state.noApproval = true;
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }), { code: 'CONFIG_APPROVAL_UNAVAILABLE' });
  plan = await h.execute(preview()); h.state.time += 900_001;
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }), { code: 'CONFIG_PREVIEW_REQUIRED' });
  assert.equal(h.counts('write'), 0); assert.equal(h.counts('approval'), 0);
  h.state.noApproval = false; plan = await h.execute(preview()); const controller = new AbortController();
  h.state.approval = () => { controller.abort(); return 'allowed-once'; };
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(h.counts('write'), 0);
});

test('changes before or during approval and effort withdrawal after approval all fail closed', async () => {
  const h = harness(); const params = plan => ({ action: 'apply', preview_id: plan.previewId });
  let plan = await h.execute(preview()); h.modify({ ...h.state.raw, activeConfigId: 'other' });
  await assert.rejects(h.execute(params(plan)), { code: 'CONFIG_PREVIEW_STALE' }); assert.equal(h.counts('approval'), 0);
  plan = await h.execute(preview(newTarget, { preset_id: 'pool-1' }));
  h.state.approval = () => { h.modify({ ...h.state.raw, enabled: false }); return 'allowed-once'; };
  await assert.rejects(h.execute(params(plan)), { code: 'CONFIG_PREVIEW_STALE' });
  plan = await h.execute(preview()); h.state.approval = () => { h.state.effort = 'low'; return 'allowed-once'; };
  await assert.rejects(h.execute(params(plan)), { code: 'CONFIG_EFFORT_UNAVAILABLE' });
  assert.equal(h.counts('write'), 0);
});

test('CAS race and unverified write receipts are distinguished and never automatically retried', async () => {
  for (const [mutate, code] of [
    [() => { throw Object.assign(Error('secret settings'), { code: 'SETTINGS_CONFLICT' }); }, 'CONFIG_PREVIEW_STALE'],
    [() => { throw Object.assign(Error(), { code: 'CONFIG_BUSY' }); }, 'CONFIG_BUSY'],
    [() => { throw Error('secret settings'); }, 'CONFIG_SAVE_UNVERIFIED'],
    [() => {}, 'CONFIG_SAVE_UNVERIFIED'],
  ]) {
    const h = harness(), plan = await h.execute(preview()); h.state.write = mutate;
    const request = { action: 'apply', preview_id: plan.previewId };
    await assert.rejects(h.execute(request), err => err.code === code && !err.message.includes('secret'));
    await assert.rejects(h.execute(request), { code: 'CONFIG_PREVIEW_REQUIRED' }); assert.equal(h.counts('write'), 1);
  }
});

test('read-only Settings block new edits and pending approvals without writing', async () => {
  const h = harness(), plan = await h.execute(preview());
  h.tool.getSettings().writable = false;
  await assert.rejects(h.execute(preview()), { code: 'CONFIG_TOOL_UNAVAILABLE' });
  await assert.rejects(h.execute(apply(plan)), { code: 'CONFIG_TOOL_UNAVAILABLE' });
  assert.equal(h.counts('approval'), 0); assert.equal(h.counts('write'), 0);
  assert.deepEqual(h.state.raw, fixture());
});

test('tool can initialize the first pool without changing enablement; missing settings fail closed', async () => {
  const h = harness(); h.modify(undefined);
  const initial = await h.execute({ action: 'inspect' });
  assert.equal(initial.storedSchemaVersion, null); assert.equal(initial.activePresetId, 'pool-1');
  assert.deepEqual(initial.preset, { id: 'pool-1', name: 'Default pool', pool: pool() });
  assert.equal((await h.execute({ action: 'preview', pool: pool() })).state, 'no-change');
  assert.equal(h.state.raw, undefined);
  const plan = await h.execute(preview(nonReasoning));
  await h.execute({ action: 'apply', preview_id: plan.previewId });
  assert.equal(compilePluginConfig({ ui: h.state.raw }).policy.enabled, false);
  assert.deepEqual(h.state.raw.configs, [{ ...initial.preset, pool: pool(nonReasoning) }]);
  h.state.noSettings = true;
  await assert.rejects(h.execute({ action: 'inspect' }), { code: 'CONFIG_TOOL_UNAVAILABLE' });
  h.tool.close(); await assert.rejects(h.execute({ action: 'catalog' }), { code: 'CONFIG_TOOL_UNAVAILABLE' });
});

test('creating and activating the first named pool never persists a synthetic placeholder', async () => {
  for (const id of ['new', 'pool-1']) {
    const h = harness(); h.modify(undefined);
    const request = { action: 'preview', create_pool: { id, name: 'My pool', source_ids: [] }, activate_preset_id: id };
    await assert.rejects(h.execute({ ...request, routing_enabled: true }), { code: 'INVALID_CONFIG' });
    const plan = await h.execute(request);
    assert.equal(plan.changes.routing.after.id, id); assert.equal(plan.requiresUserApproval, true);
    const blank = { id, name: 'My pool', pool: { ...pool(), experience: false, retentionDays: 90 } };
    assert.deepEqual(plan.changes.createPool, { sourceIds: [], preset: blank });
    assert.equal(h.state.raw, undefined);
    assert.deepEqual(h.calls, []);
    await h.execute(apply(plan));
    assert.deepEqual(h.state.raw, { schemaVersion: 8, delegationTendency: 'balanced', activeConfigId: id, capabilities: [], configs: [blank] });
    assert.equal(h.counts('write'), 1); assert.equal(h.counts('approval'), 1);
  }
  const h = harness(singlePool({}));
  const plan = await h.execute({ action: 'preview', create_pool: { id: 'new', name: 'New', source_ids: [] }, activate_preset_id: 'new' });
  await h.execute(apply(plan));
  assert.deepEqual(h.state.raw.configs.map(row => row.id), ['pool-1', 'new']);
});

test('creating an inactive pool without stored settings keeps the default pool selected', async () => {
  const h = harness(); h.modify(undefined);
  const plan = await h.execute({ action: 'preview', create_pool: { id: 'new', name: 'New', source_ids: [] } });
  assert.deepEqual(plan.grants, [{ kind: 'create', activate: false }]);
  assert.equal(plan.changes.routing, undefined);
  await h.execute(apply(plan));
  assert.deepEqual(h.state.raw, { schemaVersion: 8, delegationTendency: 'balanced', activeConfigId: 'pool-1', capabilities: [], configs: [
    { id: 'pool-1', name: 'Default pool', pool: pool() }, plan.changes.createPool.preset,
  ] });
  assert.equal(compilePluginConfig({ ui: h.state.raw }).policy.enabled, false);
});

test('rejected source lists neither stage a change nor displace an existing valid preview', async () => {
  const h = harness();
  const plan = await h.execute(editNote());
  const rejectProbe = () => assert.fail('invalid source lists must not query the catalog');
  h.llm.listProviders = h.llm.listModels = rejectProbe;
  for (const source_ids of [['pool-1', 'other'], ['other', 'other'], ['other', 'missing']]) {
    await assert.rejects(h.execute({ action: 'preview', create_pool: { id: 'copy', name: 'Copy', source_ids } }),
      { code: 'INVALID_CONFIG_REQUEST' });
  }
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.state.raw, fixture()); assert.deepEqual(h.state.live, fixture());
  assert.equal(h.state.revision, 7);
  assert.equal((await h.execute(apply(plan))).state, 'saved');
  assert.deepEqual(h.state.raw.configs[0].pool, pool({ ...before, note: 'New scope' }));
  assert.deepEqual(h.state.raw.configs[1], fixture().configs[1]);
  assert.deepEqual(h.calls.map(([kind]) => kind), ['approval', 'write']);
});

test('unsupported storage cannot be inspected, previewed or overwritten', async () => {
  const mixed = fixture(); mixed.configs[1] = { id: 'other', name: 'Other', defaultModel: before };
  const extra = fixture(); extra.configs[1].roles = [];
  for (const ui of [null, ...[3, 4, 5, 6, 7, 9].map(schemaVersion => ({ ...fixture(), schemaVersion })), mixed, extra,
    { ...fixture(), capabilities: [{ ...note(before, ''), sources: [] }] }, { ...fixture(), candidates: [] }]) {
    const h = harness(ui);
    for (const request of [{ action: 'inspect' }, preview()]) await assert.rejects(h.execute(request), { code: 'INVALID_CONFIG' });
    assert.equal(h.counts('write'), 0); assert.equal(h.counts('approval'), 0); assert.deepEqual(h.state.raw, ui);
  }
});

test('shared capabilities support paged listings and exact lookup without a catalog or write', async () => {
  const ui = fixture();
  ui.capabilities = [note(before, 'Review'), ...Array.from({ length: 21 }, (_, i) => note(target(`model-${i}`), `Note ${i}`))];
  const h = harness(ui), request = { action: 'inspect' };
  const first = await h.execute(request), second = await h.execute({ ...request, offset: first.nextOffset });
  assert.equal(first.nextOffset, 20); assert.equal(first.totalCapabilities, 22); assert.equal(second.nextOffset, null);
  assert.deepEqual([...first.capabilities, ...second.capabilities], ui.capabilities);
  const lookup = { ...request, capability_provider: 'p', capability_model: 'm' };
  const exact = await h.execute(lookup);
  assert.deepEqual(exact.capability, ui.capabilities[0]); assert.deepEqual(exact.affectedPresets, [first.presets[0]]);
  assert.equal(Object.hasOwn(exact, 'nextOffset'), false);
  const missing = await h.execute({ ...lookup, capability_model: 'plain' });
  assert.equal(missing.capability, null); assert.deepEqual(missing.affectedPresets, [first.presets[1]]);
  assert.deepEqual(h.calls, []); assert.deepEqual(h.state.raw, ui);
});

test('shared capability edits are strict incremental updates, independent of catalog or effort', async () => {
  const raw = fixture(), offline = { provider: 'offline', model: 'not-listed', effort: null };
  raw.configs[0].pool.targets.push(offline);
  raw.configs[1].pool.targets.push({ ...offline, effort: 'historic' });
  raw.capabilities = [note(before, 'Keep this')];
  const h = harness(raw);
  h.llm.listProviders = () => assert.fail('capability texts must not require the catalog');
  const offlineNote = note(offline, 'Specialized capability');
  for (const capabilities of [[offlineNote, offlineNote], [{ ...offlineNote, description: 'x'.repeat(1001) }], [{ ...offlineNote, effort: null }]]) {
    await assert.rejects(h.execute({ action: 'preview', capabilities }), { code: 'INVALID_CONFIG' });
  }
  for (const sources of [undefined, []]) {
    await assert.rejects(h.execute({ action: 'preview', capabilities: [{ ...offlineNote, sources }] }), { code: 'INVALID_CONFIG' });
  }
  assert.deepEqual(h.calls, []);
  const plan = await h.execute({ action: 'preview', preset_id: 'other', capabilities: [offlineNote] });
  assert.deepEqual(plan.affectedPresets.map(({ id }) => id), ['pool-1', 'other']);
  assert.deepEqual(plan.changes.capabilities[0], { provider: offline.provider, model: offline.model, before: null,
    after: offlineNote.description, affectedPresets: plan.affectedPresets });
  const original = structuredClone(offlineNote);
  offlineNote.description = 'Changed after preview';
  plan.changes.capabilities[0].after = 'Changed after preview';
  plan.affectedPresets[0].name = 'Changed after preview';
  const receipt = await h.execute(apply(plan));
  assert.deepEqual(receipt.affectedPresets, [{ id: 'pool-1', name: 'Active' }, { id: 'other', name: 'Other' }]);
  assert.deepEqual(h.state.raw, { ...raw, capabilities: [...raw.capabilities, original] });
  const noChange = await h.execute({ action: 'preview', capabilities: [original, note(newTarget, '')] });
  assert.equal(noChange.state, 'no-change'); assert.equal(h.counts('write'), 1);
});
