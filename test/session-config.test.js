import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionConfig } from '../src/session-config.js';
import { compileStoredConfig } from './preset-fixture.js';

const before = { id: 'old', name: 'Old', provider: 'p', model: 'm', effort: 'low' };
const newProfile = { id: 'new', name: 'Deep', provider: 'q', model: 'reasoner', effort: 'high', description: 'Deliberate on hard tasks' };
const nonReasoning = { id: 'plain', name: 'Plain', provider: 'p', model: 'plain', effort: null };
const fixture = () => ({ schemaVersion: 6, enabled: true, limits: { maxActivePerModel: 2 }, activeConfigId: 'active',
  configs: [{ id: 'active', name: 'Active', candidates: [before], defaultCandidateId: 'old' },
    { id: 'other', name: 'Other', candidates: [nonReasoning], defaultCandidateId: 'plain' }] });
const preview = (candidate = newProfile, extra) => ({ action: 'preview', candidates: [candidate], default_candidate_id: candidate.id, ...extra });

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
      return [{ ns: 'delegation-router', revision: state.revision, value: { ui: structuredClone(state.raw) }, applies: 'live', schema: { dict: { ui: {} } } }];
    },
    async mutate(ns, ops, expectedRevision) {
      calls.push(['write', ns, ops, expectedRevision]);
      assert.equal(ns, 'delegation-router');
      if (state.write) return state.write(ops);
      assert.equal(expectedRevision, state.revision);
      assert.deepEqual(ops.map(({ op, path }) => ({ op, path })), [{ op: 'set', path: ['ui'] }]);
      compileStoredConfig(ops[0].value);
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
  const plan = async () => ({ action: 'apply', preview_id: (await h.execute(preview())).previewId });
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
    const {previewId} = await h.execute(preview());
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

test('catalog offers all providers without lookup in a stored pool; filtering and null effort are exact', async () => {
  const h = harness();
  const inspected = await h.execute({ action: 'inspect' });
  assert.equal(inspected.activePresetId, 'active'); assert.equal(inspected.preset.defaultCandidateId, 'old');
  assert.deepEqual(inspected.presets.map(entry => entry.id), ['active', 'other']);
  const catalog = await h.execute({ action: 'catalog' });
  assert.deepEqual(catalog.models.map(({ provider, model }) => [provider, model]), [['p', 'm'], ['p', 'plain'], ['q', 'reasoner']]);
  assert.deepEqual(catalog.models[1].efforts, [{ id: null }]);
  assert.deepEqual((await h.execute({ action: 'catalog', provider: 'q', query: 'REASON' })).models, [catalog.models[2]]);
  assert.equal(h.counts('write'), 0);
  await assert.rejects(h.execute({ action: 'inspect', preset_id: 'ACTIVE' }), { code: 'PRESET_NOT_FOUND' });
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
  assert.deepEqual(plan.target, { id: 'active', name: 'Active' });
  assert.deepEqual(plan.changes, { added: [newProfile], changed: [], removed: [before], default: { before: 'old', after: 'new' }, order: ['new'] });
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }, { agent: {} }), { code: 'CONFIG_PREVIEW_REQUIRED' });
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId, confirmed: true }), { code: 'INVALID_CONFIG_REQUEST' });
  const receipt = await h.execute({ action: 'apply', preview_id: plan.previewId });
  assert.deepEqual(receipt, { action: 'apply', state: 'saved', target: plan.target, revision: 8 });
  assert.deepEqual(h.state.raw.configs[0].candidates, [newProfile]);
  assert.equal(h.state.raw.configs[0].defaultCandidateId, 'new'); assert.equal(h.state.raw.activeConfigId, 'active');
  assert.equal(h.state.raw.enabled, baseline.enabled); assert.deepEqual(h.state.raw.limits, baseline.limits);
  assert.deepEqual(h.state.raw.configs[1], baseline.configs[1]); assert.equal(Object.hasOwn(h.state.raw, 'candidates'), false);
  assert.deepEqual(h.calls.map(([tag]) => tag), ['metadata', 'approval', 'metadata', 'write']);
  assert.match(h.calls[1][1].reason, /"removed":\[\{"id":"old"/);
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }), { code: 'CONFIG_PREVIEW_REQUIRED' });
});

test('no-change previews never rewrite settings; named inactive writes do not switch active preset', async () => {
  const h = harness();
  const noChange = await h.execute(preview(before));
  assert.equal(noChange.state, 'no-change'); assert.equal(h.counts('write'), 0);
  const plan = await h.execute(preview(newProfile, { preset_id: 'other' }));
  assert.equal(plan.target.id, 'other');
  await h.execute({ action: 'apply', preview_id: plan.previewId });
  assert.equal(h.state.raw.activeConfigId, 'active');
  assert.deepEqual(compileStoredConfig(h.state.raw), compileStoredConfig(fixture()));
  assert.deepEqual(h.state.raw.configs[1].candidates, [newProfile]);
});

test('rejects unadvertised or ambiguous settings, and accepts a nullable default only for a non-enabled target', async () => {
  const h = harness();
  for (const invalid of [preview({ ...newProfile, effort: null }), preview({ ...newProfile, effort: 'invented' }), preview({ ...nonReasoning, effort: 'low' })]) {
    await assert.rejects(h.execute(invalid), { code: 'CONFIG_EFFORT_UNAVAILABLE' });
  }
  await assert.rejects(h.execute(preview({ ...newProfile, provider: 'missing' })), { code: 'CONFIG_ROUTE_UNAVAILABLE' });
  h.state.metadataFailure = true;
  await assert.rejects(h.execute(preview()), err => err.code === 'CONFIG_ROUTE_UNAVAILABLE' && !err.message.includes('secret'));
  await assert.rejects(h.execute({ action: 'preview', candidates: [], default_candidate_id: null }), { code: 'INVALID_CONFIG' });
  const empty = await h.execute({ action: 'preview', preset_id: 'other', candidates: [], default_candidate_id: null });
  assert.equal(empty.changes.default.after, null);
  assert.equal(h.counts('approval'), 0); assert.equal(h.counts('write'), 0);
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
  plan = await h.execute(preview(newProfile, { preset_id: 'active' }));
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

test('tool can initialize the first preset without changing enablement; missing settings fail closed', async () => {
  const h = harness(); h.modify(undefined);
  assert.equal((await h.execute({ action: 'inspect' })).preset.id, 'config-1');
  const plan = await h.execute(preview(nonReasoning));
  await h.execute({ action: 'apply', preview_id: plan.previewId });
  assert.equal(compileStoredConfig(h.state.raw).enabled, false);
  assert.deepEqual(compileStoredConfig(h.state.raw).candidates, [nonReasoning]);
  h.state.noSettings = true;
  await assert.rejects(h.execute({ action: 'inspect' }), { code: 'CONFIG_TOOL_UNAVAILABLE' });
  h.tool.close(); await assert.rejects(h.execute({ action: 'catalog' }), { code: 'CONFIG_TOOL_UNAVAILABLE' });
});


test('unsupported storage cannot be inspected, previewed or overwritten', async () => {
  for (const ui of [{ schemaVersion: 3, candidates: [before] }, { ...fixture(), schemaVersion: 4 }, { ...fixture(), schemaVersion: 5 }, { ...fixture(), candidates: [] }]) {
    const h = harness(ui);
    for (const request of [{ action: 'inspect' }, preview()]) await assert.rejects(h.execute(request), { code: 'INVALID_CONFIG' });
    assert.equal(h.counts('write'), 0); assert.equal(h.counts('approval'), 0); assert.deepEqual(h.state.raw, ui);
  }
});
