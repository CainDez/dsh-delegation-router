import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionConfig, sessionConfigParameters } from '../src/session-config.js';
import { compileStoredConfig } from './preset-fixture.js';

const before = { provider: 'p', model: 'm', effort: 'low' };
const newTarget = { provider: 'q', model: 'reasoner', effort: 'high' };
const nonReasoning = { provider: 'p', model: 'plain', effort: null };
const fixture = () => ({ schemaVersion: 7, enabled: true, limits: { maxActivePerModel: 2 }, activeConfigId: 'active',
  configs: [{ id: 'active', name: 'Active', defaultModel: before },
    { id: 'other', name: 'Other', defaultModel: nonReasoning }] });
const preview = (target = newTarget, extra) => ({ action: 'preview', default_model: target, ...extra });
const role = (target, extra) => ({ id: 'review', name: 'Review', levels: [{ name: 'Routine', criteria: 'Review one file', ...target }], ...extra });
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

test('a hidden override, including an inactive preset, is never silently replaced by effective data', async () => {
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

test('an exact edit in a large migrated manual list fits approval without repeating all unchanged targets', async () => {
  const candidates = Array.from({length:128}, (_,i) => ({id:`c${i}`,name:`Name ${i}`,provider:'test-provider',model:`fictional-model-${i}`,effort:'high'}));
  const h = harness({schemaVersion:6, activeConfigId:'a', configs:[{id:'a',name:'First',defaultCandidateId:'c0',candidates}]});
  const manual = (await h.execute({action:'inspect'})).preset.manualModels;
  const changed = manual.toReversed();
  const [removed] = changed.splice(2, 1, newTarget);
  const plan = await h.execute({action:'preview',manual_models:changed});
  const delta = plan.changes.manualModels;
  assert.deepEqual(delta.removed, [{index:124,target:removed}]);
  assert.deepEqual(delta.added, [{index:2,target:newTarget}]);
  const restored = delta.retainedInOrderByOriginalIndex.map(i => manual[i]);
  for (const {index,target} of delta.added) restored.splice(index,0,target);
  assert.deepEqual(restored, changed);
  await h.execute(apply(plan));
  assert.deepEqual(h.state.raw.configs[0].manualModels, changed);
  assert.deepEqual(JSON.parse(h.calls.find(([kind]) => kind === 'approval')[1].reason.split('\n')[1]).manualModels, delta);
});

test('catalog offers all providers without lookup in a stored pool; filtering and null effort are exact', async () => {
  const h = harness();
  const inspected = await h.execute({ action: 'inspect' });
  assert.equal(inspected.activePresetId, 'active'); assert.deepEqual(inspected.preset.defaultModel, before);
  assert.equal(inspected.schemaVersion, 7); assert.equal(inspected.storedSchemaVersion, 7);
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
  assert.deepEqual(plan.changes, { defaultModel: { before, after: newTarget } });
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }, { agent: {} }), { code: 'CONFIG_PREVIEW_REQUIRED' });
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId, confirmed: true }), { code: 'INVALID_CONFIG_REQUEST' });
  const receipt = await h.execute({ action: 'apply', preview_id: plan.previewId });
  assert.deepEqual(receipt, { action: 'apply', state: 'saved', target: plan.target, revision: 8 });
  assert.deepEqual(h.state.raw.configs[0].defaultModel, newTarget);
  assert.equal(h.state.raw.activeConfigId, 'active');
  assert.equal(h.state.raw.enabled, baseline.enabled); assert.deepEqual(h.state.raw.limits, baseline.limits);
  assert.deepEqual(h.state.raw.configs[1], baseline.configs[1]); assert.equal(Object.hasOwn(h.state.raw, 'candidates'), false);
  assert.deepEqual(h.calls.map(([tag]) => tag), ['metadata', 'approval', 'metadata', 'write']);
  assert.deepEqual(JSON.parse(h.calls[1][1].reason.split('\n')[1]), plan.changes);
  await assert.rejects(h.execute({ action: 'apply', preview_id: plan.previewId }), { code: 'CONFIG_PREVIEW_REQUIRED' });
});

test('no-change previews never rewrite settings; named inactive writes do not switch active preset', async () => {
  const h = harness();
  const noChange = await h.execute(preview(before));
  assert.equal(noChange.state, 'no-change'); assert.equal(h.counts('write'), 0);
  const plan = await h.execute(preview(newTarget, { preset_id: 'other' }));
  assert.equal(plan.target.id, 'other');
  await h.execute({ action: 'apply', preview_id: plan.previewId });
  assert.equal(h.state.raw.activeConfigId, 'active');
  assert.deepEqual(compileStoredConfig(h.state.raw), compileStoredConfig(fixture()));
  assert.deepEqual(h.state.raw.configs[1].defaultModel, newTarget);
});

test('text-only role edits preserve an inactive preset’s absent default, manual list and raw name without the catalog', async () => {
  const raw = fixture(); raw.configs[0].roles = [role(before)];
  const previous = role(nonReasoning, { description: 'Previous purpose', handoff: 'Send summary' });
  const { defaultModel: _unused, ...inactive } = raw.configs[1];
  raw.configs[1] = { ...inactive, name: ' Other ', manualModels: [newTarget], roles: [previous] };
  const h = harness(raw);
  h.llm.listProviders = () => assert.fail('roles-only changes must not require the catalog');
  const params = { preset_id: 'other' };
  const snapshot = await h.execute({ action: 'inspect', ...params });
  assert.deepEqual(snapshot.preset, { ...raw.configs[1], name: 'Other' });
  const edited = { ...previous.levels[0], name: 'Standard', criteria: 'Review multiple components' };
  const nextRole = role(nonReasoning, { name: 'Code review', levels: [edited] });
  const roles = structuredClone([nextRole]);
  const plan = await h.execute({ action: 'preview', ...params, roles });
  assert.equal(plan.state, 'not-saved');
  assert.deepEqual(plan.target, { id: 'other', name: 'Other' });
  assert.deepEqual(h.state.raw, raw); assert.equal(h.counts('write'), 0); assert.equal(h.counts('approval'), 0);
  assert.deepEqual(plan.changes, { roles: {
    added: [], removed: [], changed: [{ id: 'review', name: { before: 'Review', after: 'Code review' },
      description: { before: 'Previous purpose', after: null }, handoff: { before: 'Send summary', after: null },
       levels: [{ level: 1, before: previous.levels[0], after: edited }] }],
  } });
  roles[0].levels[0].criteria = 'Changed after preview'; // The submitted array cannot change the approved write.
  assert.deepEqual(await h.execute(apply(plan)), { action: 'apply', state: 'saved', target: plan.target, revision: 8 });
  assert.deepEqual(h.state.raw, { ...raw, configs: [raw.configs[0], { ...raw.configs[1], roles: [nextRole] }] });
  assert.equal(Object.hasOwn(h.state.raw.configs[1], 'defaultModel'), false);
  assert.deepEqual(h.calls.map(([tag]) => tag), ['approval', 'write']);
  assert.deepEqual(JSON.parse(h.calls[0][1].reason.split('\n')[1]), plan.changes);
  assert.deepEqual((await h.execute({ action: 'inspect', ...params })).preset.roles, [nextRole]);
  const empty = await h.execute({ action: 'preview', ...params, roles: [] });
  assert.deepEqual(empty.changes.roles, { added: [], changed: [], removed: [nextRole], order: { before: ['review'], after: [] } });
  assert.equal((await h.execute(apply(empty))).state, 'saved');
  assert.deepEqual((await h.execute({ action: 'inspect', ...params })).preset.roles, []);
  const noChange = await h.execute({ action: 'preview', ...params, roles: [] });
  assert.equal(noChange.state, 'no-change'); assert.equal(noChange.previewId, undefined);
  assert.deepEqual(h.state.raw.configs[0], raw.configs[0]); assert.equal(h.counts('metadata'), 0); assert.equal(h.counts('write'), 2);
});

test('default, roles and manual options are independent; joint remaps verify each new target once', async () => {
  const raw = fixture(); raw.configs[0].roles = [role(before)];
  raw.configs[1].roles = [role(nonReasoning)];
  const h = harness(raw);
  const defaultOnly = await h.execute(preview());
  assert.equal(Object.hasOwn(defaultOnly.changes, 'roles'), false);
  assert.equal((await h.execute(apply(defaultOnly))).state, 'saved');
  assert.deepEqual(h.state.raw.configs[0], { ...raw.configs[0], defaultModel: newTarget });
  const remapped = role(newTarget);
  const joint = await h.execute({ action: 'preview', roles: [remapped], manual_models: [newTarget, nonReasoning] });
  assert.deepEqual(joint.changes, { manualModels: { before: null, after: [newTarget, nonReasoning], present: { before: false, after: true } },
    roles: { added: [], removed: [], changed: [{ id: 'review', levels: [{ level: 1, before: role(before).levels[0], after: remapped.levels[0] }] }] },
  });
  h.state.effort = 'low';
  await assert.rejects(h.execute(apply(joint)), { code: 'CONFIG_EFFORT_UNAVAILABLE' });
  assert.equal(h.counts('write'), 1);
  h.state.effort = 'high';
  assert.equal((await h.execute(apply(await h.execute({ action: 'preview', roles: [remapped], manual_models: [newTarget, nonReasoning] })))).state, 'saved');
  assert.deepEqual(h.state.raw.configs, [{ ...raw.configs[0], defaultModel: newTarget, manualModels: [newTarget, nonReasoning], roles: [remapped] }, raw.configs[1]]);
  assert.equal(h.calls.filter(([tag, provider]) => tag === 'metadata' && provider === 'q').length, 6);
  assert.equal(h.calls.filter(([tag, provider, model]) => tag === 'metadata' && provider === 'p' && model === 'plain').length, 4);
  assert.equal(h.calls.filter(([tag, provider, model]) => tag === 'metadata' && provider === 'p' && model === 'm').length, 0);
  const clearAndReplace = await h.execute(preview(nonReasoning, { roles: [], manual_models: [] }));
  assert.equal((await h.execute(apply(clearAndReplace))).state, 'saved');
  assert.deepEqual(h.state.raw.configs[0], { ...raw.configs[0], defaultModel: nonReasoning, manualModels: [], roles: [] });
});

test('new assignments require catalog validation; reordering whole unchanged roles does not', async () => {
  const h = harness();
  const review = role(before), design = role(before, { id: 'design', name: 'Design' });
  const add = await h.execute(preview(before, { roles: [review, design] }));
  assert.deepEqual(add.changes.roles, { added: [review, design], changed: [], removed: [],
    order: { before: [], after: ['review', 'design'] }, present: { before: false, after: true },
  });
  assert.equal((await h.execute(apply(add))).state, 'saved');
  assert.deepEqual(h.calls.filter(([kind]) => kind === 'metadata'), [['metadata', 'p', 'm'], ['metadata', 'p', 'm']]);
  h.llm.listProviders = () => assert.fail('unchanged role targets must not require the catalog');
  const reorder = await h.execute({ action: 'preview', roles: [design, review] });
  assert.deepEqual(reorder.changes.roles, { added: [], changed: [], removed: [], order: { before: ['review', 'design'], after: ['design', 'review'] } });
  assert.equal((await h.execute(apply(reorder))).state, 'saved');
  assert.deepEqual((await h.execute({ action: 'inspect' })).preset.roles, [design, review]);
});

test('supplied role replacements disclose removal of an undefined optional storage field', async () => {
  const raw = fixture(); raw.configs[0].roles = [role(before, { description: undefined })];
  const h = harness(raw), plan = await h.execute({ action: 'preview', roles: [role(before)] });
  assert.deepEqual(plan.changes.roles.changed, [{ id: 'review', description: { before: null, after: null,
    present: { before: true, after: false } },
  }]);
  assert.equal((await h.execute(apply(plan))).state, 'saved');
  assert.deepEqual(h.state.raw.configs[0].roles, [role(before)]);
});

test('a changed default revalidates the live catalog even when that target is already a manual option', async () => {
  const raw = fixture(); raw.configs[0].manualModels = [nonReasoning];
  const h = harness(raw);
  const plan = await h.execute(preview(nonReasoning));
  assert.deepEqual(plan.changes, { defaultModel: { before, after: nonReasoning } });
  const resolve = h.llm.resolveModelInfo;
  h.llm.resolveModelInfo = (provider, id) => id === 'plain' ? Promise.reject(Error('unavailable')) : resolve(provider, id);
  await assert.rejects(h.execute(apply(plan)), { code: 'CONFIG_ROUTE_UNAVAILABLE' });
  assert.equal(h.counts('approval'), 1); assert.equal(h.counts('write'), 0);
  assert.deepEqual(h.state.raw.configs[0].defaultModel, before);
});

test('preview rejects legacy parameters, incomplete direct targets and invalid data anywhere in stored presets', async () => {
  const h = harness();
  assert.equal(Object.hasOwn(sessionConfigParameters, 'candidates'), false);
  assert.equal(Object.hasOwn(sessionConfigParameters, 'default_candidate_id'), false);
  for (const params of [
    {}, { candidates: [before] }, { default_candidate_id: 'old' }, { roles: null }, { roles: {} },
    { roles: [], candidates: [before] }, { roles: [], default_candidate_id: null },
    { roles: [], candidates: undefined, default_candidate_id: 'old' },
    { roles: [], candidates: [before], default_candidate_id: undefined },
    { default_model: undefined }, { default_model: [] }, { manual_models: {} }, { capabilities: null },
  ]) await assert.rejects(h.execute({ action: 'preview', ...params }), { code: 'INVALID_CONFIG_REQUEST' });
  await assert.rejects(h.execute({ action: 'inspect', roles: [] }), { code: 'INVALID_CONFIG_REQUEST' });
  await assert.rejects(h.execute({ action: 'inspect', capability_model: 'm' }), { code: 'INVALID_CONFIG_REQUEST' });
  const accessor = { action: 'preview' };
  Object.defineProperty(accessor, 'default_model', { enumerable: true, get: () => assert.fail('must not run accessors') });
  await assert.rejects(h.execute(accessor), { code: 'INVALID_CONFIG_REQUEST' });
  const descriptor = role(before);
  Object.defineProperty(descriptor.levels[0], 'criteria', { get: () => assert.fail('must not run accessors') });
  const level = role(before).levels[0];
  for (const roles of [[role({ candidateId: 'plain' })], [descriptor], [role(before, { levels: [{ ...level, criteria: '' }] })],
    [role(before, { levels: [{ ...level, name: '' }] })],
    [role(before, { levels: [level, { ...level, name: 'routine' }] })]]) {
    await assert.rejects(h.execute({ action: 'preview', roles }), { code: 'INVALID_CONFIG' });
  }
  for (const params of [{ default_model: { provider: 'p', model: 'm' } }, { manual_models: [nonReasoning, nonReasoning] },
    { manual_models: Array.from({ length: 129 }, (_, i) => ({ ...nonReasoning, model: `manual-${i}` })) }]) {
    await assert.rejects(h.execute({ action: 'preview', ...params }), { code: 'INVALID_CONFIG' });
  }
  assert.deepEqual(h.calls, []);
  const broken = fixture(); broken.configs[1].roles = [role({ candidateId: 'old' })];
  const other = harness(broken);
  await assert.rejects(other.execute({ action: 'inspect' }), { code: 'INVALID_CONFIG' });
  await assert.rejects(other.execute({ action: 'preview', roles: [role(before)] }), { code: 'INVALID_CONFIG' });
  assert.deepEqual(other.calls, []); assert.deepEqual(other.state.raw, broken);
});

test('roles-only previews enforce the UTF-8 approval size and never retry stale or unverified saves', async () => {
  const raw = fixture(); raw.configs[0].roles = [role(before)];
  const h = harness(raw), request = { action: 'preview', roles: [role(before, { description: 'New scope' })] };
  const oversized = Array.from({ length: 2 }, (_, i) => role(before, { id: `role-${i}`, name: `Role ${i}`,
    levels: Array.from({ length: 8 }, (_, j) => ({ name: `Level ${j}`, criteria: '准'.repeat(500), ...before })),
  }));
  await assert.rejects(h.execute({ ...request, roles: oversized }), { code: 'CONFIG_PREVIEW_TOO_LARGE' });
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
  assert.deepEqual(h.state.raw.configs[0].roles, raw.configs[0].roles);
});

test('rejects unadvertised or ambiguous settings, and accepts a nullable default only for a non-enabled target', async () => {
  const h = harness();
  for (const invalid of [preview({ ...newTarget, effort: null }), preview({ ...newTarget, effort: 'invented' }), preview({ ...nonReasoning, effort: 'low' }),
    { action: 'preview', roles: [role({ ...newTarget, effort: 'invented' })] },
    { action: 'preview', manual_models: [{ ...nonReasoning, effort: 'low' }] }]) {
    await assert.rejects(h.execute(invalid), { code: 'CONFIG_EFFORT_UNAVAILABLE' });
  }
  await assert.rejects(h.execute(preview({ ...newTarget, provider: 'missing' })), { code: 'CONFIG_ROUTE_UNAVAILABLE' });
  h.state.metadataFailure = true;
  await assert.rejects(h.execute(preview()), err => err.code === 'CONFIG_ROUTE_UNAVAILABLE' && !err.message.includes('secret'));
  await assert.rejects(h.execute(preview(null)), { code: 'INVALID_CONFIG' });
  const empty = await h.execute(preview(null, { preset_id: 'other' }));
  assert.deepEqual(empty.changes.defaultModel, { before: nonReasoning, after: null, present: { before: true, after: false } });
  assert.equal(h.counts('approval'), 0); assert.equal(h.counts('write'), 0);
  assert.equal((await h.execute(apply(empty))).state, 'saved');
  assert.equal(Object.hasOwn(h.state.raw.configs[1], 'defaultModel'), false);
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
  plan = await h.execute(preview(newTarget, { preset_id: 'active' }));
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
  assert.deepEqual(compileStoredConfig(h.state.raw).defaultModel, nonReasoning);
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

test('valid v6 storage is read as v7 with exact conflict sources; only a changed and approved preview migrates it', async () => {
  const legacy = { schemaVersion: 6, activeConfigId: 'active', enabled: true, limits: { maxActivePerModel: 2 }, configs: [
    { id: 'active', name: ' Active ', defaultCandidateId: 'active-model', candidates: [
      { id: 'active-model', name: 'Primary', ...before, description: 'Code review' },
      { id: 'plain-model', name: 'Extra', ...nonReasoning },
    ], roles: [{ id: 'review', name: 'Review', levels: [{ name: 'Routine', criteria: 'Review one file', candidateId: 'active-model' }] }] },
    { id: 'other', name: 'Other', defaultCandidateId: 'other-model', candidates: [
      { id: 'other-model', name: 'Other primary', ...before, description: 'Design review' },
    ] },
  ] };
  const h = harness(legacy), sources = [
    { presetId: 'active', presetName: 'Active', id: 'active-model', name: 'Primary', effort: 'low', description: 'Code review' },
    { presetId: 'other', presetName: 'Other', id: 'other-model', name: 'Other primary', effort: 'low', description: 'Design review' },
  ];
  h.llm.listProviders = () => assert.fail('migration or editing a text field must not require the catalog');
  const lookup = { action: 'inspect', capability_provider: 'p', capability_model: 'm' };
  const inspected = await h.execute(lookup);
  assert.equal(inspected.storedSchemaVersion, 6); assert.equal(inspected.schemaVersion, 7);
  assert.deepEqual(inspected.preset.defaultModel, before);
  assert.deepEqual(inspected.preset.manualModels, [nonReasoning]);
  assert.deepEqual(inspected.preset.roles, [role(before)]);
  assert.deepEqual(inspected.capability, { ...note(before, ''), conflictingSources: true, sourceCount: 2, sources });
  assert.deepEqual(inspected.affectedPresets.map(({ id }) => id), ['active', 'other']);
  assert.deepEqual(inspected.migration.presets.map(({ id }) => id), ['active', 'other']);
  const noChange = await h.execute(preview(before, { roles: [role(before)], capabilities: [note(before, '')] }));
  assert.equal(noChange.state, 'no-change'); assert.equal(noChange.previewId, undefined);
  assert.deepEqual(noChange.migration, inspected.migration);
  assert.deepEqual(h.state.raw, legacy); assert.deepEqual(h.calls, []);

  const request = { action: 'preview', capabilities: [note(before, 'Shared review capability')] };
  const denied = await h.execute(request);
  h.state.approval = 'rejected';
  await assert.rejects(h.execute(apply(denied)), { code: 'CONFIG_NOT_APPROVED' });
  assert.deepEqual(h.state.raw, legacy); assert.equal(h.counts('write'), 0);

  const changed = await h.execute(request);
  assert.deepEqual(changed.migration, inspected.migration);
  assert.deepEqual(changed.changes.capabilities, [{ provider: 'p', model: 'm', before: '', after: 'Shared review capability', affectedPresets: inspected.affectedPresets }]);
  h.state.approval = 'allowed-once';
  const receipt = await h.execute(apply(changed));
  assert.equal(receipt.state, 'saved'); assert.deepEqual(receipt.migration, inspected.migration);
  assert.deepEqual(receipt.affectedPresets, inspected.affectedPresets);
  assert.equal(h.counts('write'), 1); assert.equal(h.counts('metadata'), 0);
  assert.deepEqual(JSON.parse(h.calls.filter(([kind]) => kind === 'approval')[1][1].reason.split('\n')[1]), { ...changed.changes, migration: changed.migration });
  assert.equal(h.state.raw.schemaVersion, 7); assert.equal(h.state.raw.enabled, true);
  assert.deepEqual(h.state.raw.limits, legacy.limits); assert.equal(h.state.raw.activeConfigId, legacy.activeConfigId);
  assert.deepEqual(h.state.raw.configs, [
    { id: 'active', name: ' Active ', defaultModel: before, manualModels: [nonReasoning], roles: [role(before)] },
    { id: 'other', name: 'Other', defaultModel: before },
  ]);
  assert.deepEqual((await h.execute(lookup)).capability, { ...inspected.capability, description: 'Shared review capability' });

  const clear = await h.execute({ action: 'preview', capabilities: [note(before, '')] });
  assert.equal((await h.execute(apply(clear))).state, 'saved');
  assert.deepEqual(h.state.raw.capabilities[0], { ...note(before, ''), sources });
  assert.deepEqual(h.state.raw.capabilities[1], { ...note(nonReasoning, ''), sources: [
    { presetId: 'active', presetName: 'Active', id: 'plain-model', name: 'Extra', effort: null },
  ] });
});

test('shared capability edits are strict incremental updates, independent of catalog or effort', async () => {
  const raw = fixture(), offline = { provider: 'offline', model: 'not-listed', effort: null };
  raw.configs[0].roles = [role(offline)];
  raw.configs[1].manualModels = [{ ...offline, effort: 'historic' }];
  raw.capabilities = [note(before, 'Keep this')];
  const h = harness(raw);
  h.llm.listProviders = () => assert.fail('capability texts must not require the catalog');
  const offlineNote = note(offline, 'Specialized capability');
  for (const capabilities of [[offlineNote, offlineNote], [{ ...offlineNote, description: 'x'.repeat(1001) }], [{ ...offlineNote, effort: null }]]) {
    await assert.rejects(h.execute({ action: 'preview', capabilities }), { code: 'INVALID_CONFIG' });
  }
  for (const sources of [undefined, []]) {
    await assert.rejects(h.execute({ action: 'preview', capabilities: [{ ...offlineNote, sources }] }), { code: 'INVALID_CONFIG_REQUEST' });
  }
  assert.deepEqual(h.calls, []);
  const plan = await h.execute({ action: 'preview', preset_id: 'other', capabilities: [offlineNote] });
  assert.deepEqual(plan.affectedPresets.map(({ id }) => id), ['active', 'other']);
  assert.deepEqual(plan.changes.capabilities[0], { provider: offline.provider, model: offline.model, before: null,
    after: offlineNote.description, affectedPresets: plan.affectedPresets });
  const original = structuredClone(offlineNote);
  offlineNote.description = 'Changed after preview';
  plan.changes.capabilities[0].after = 'Changed after preview';
  plan.affectedPresets[0].name = 'Changed after preview';
  const receipt = await h.execute(apply(plan));
  assert.deepEqual(receipt.affectedPresets, [{ id: 'active', name: 'Active' }, { id: 'other', name: 'Other' }]);
  assert.deepEqual(h.state.raw, { ...raw, capabilities: [...raw.capabilities, original] });
  const noChange = await h.execute({ action: 'preview', capabilities: [original, note(newTarget, '')] });
  assert.equal(noChange.state, 'no-change'); assert.equal(h.counts('write'), 1);
});
