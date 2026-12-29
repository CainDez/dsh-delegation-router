import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { configuredTargets, normalizeConfigSets, targetKey, toDirectConfig } from './config.js';
import { fail } from './errors.js';
import { loadModelCatalog } from './model-catalog.js';

const TOOL = 'delegation_config';
const PREVIEW_TTL_MS = 15 * 60 * 1000;
const CATALOG_PAGE = 50;
const CAPABILITY_PAGE = 20;
const PREVIEW_FIELDS = ['roles', 'default_model', 'manual_models', 'capabilities'];
const ACTION_FIELDS = {
  inspect: ['preset_id', 'capability_provider', 'capability_model', 'offset'], catalog: ['provider', 'query', 'offset'],
  preview: ['preset_id', ...PREVIEW_FIELDS], apply: ['preview_id'],
};

const modelFields = {
  provider: { type: 'string', required: true }, model: { type: 'string', required: true },
};
const targetFields = {
  ...modelFields,
  effort: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true, description: 'Exact advertised effort, or null only for a model with no configurable effort.' },
};
const targetObject = { type: 'object', additionalProperties: false, properties: targetFields };
const capabilityFields = { ...modelFields, description: { type: 'string', required: true, description: 'Shared capability description, up to 1000 characters. Use an empty string to clear it without discarding legacy sources.' } };

// DSH's defineTool DSL rejects JSON Schema length, pattern and item limits.
// normalizeConfigSets enforces them on the complete resulting preset.
const roleLevelFields = {
  name: { type: 'string', required: true, description: 'Unique level name within this role, 1–80 characters.' },
  criteria: { type: 'string', required: true, description: 'How to identify this difficulty, 1–500 characters.' },
  ...targetFields,
};

const roleFields = {
  id: { type: 'string', required: true, description: 'Stable ID, 1–120 ASCII letters, digits or ._-; start with a letter or digit.' },
  name: { type: 'string', required: true, description: 'Unique role name within this preset, 1–120 characters.' },
  description: { type: 'string', description: 'Scope of this role, up to 500 characters.' },
  handoff: { type: 'string', description: 'Escalation or handoff guidance, up to 500 characters.' },
  levels: { type: 'array', required: true, description: '1–8 levels ordered by increasing difficulty. Use just one if undivided.',
    items: { type: 'object', additionalProperties: false, properties: roleLevelFields } },
};

export const sessionConfigParameters = {
  action: { type: 'string', required: true, enum: Object.keys(ACTION_FIELDS) },
  preset_id: { type: 'string', description: 'inspect/preview: exact preset ID; defaults to the active preset.' },
  capability_provider: { type: 'string', description: 'inspect: pair with capability_model to read the exact model’s shared description and legacy sources.' },
  capability_model: { type: 'string', description: 'inspect: exact model ID, paired with capability_provider.' },
  provider: { type: 'string', description: 'catalog: optional exact provider ID.' },
  query: { type: 'string', description: 'catalog: optional case-insensitive model ID/name search. Omit filters to read the full host catalog.' },
  offset: { type: 'integer', description: 'inspect/catalog: continue at nextOffset, if returned.' },
  default_model: { oneOf: [targetObject, { type: 'null' }], description: 'preview: replace this preset’s default model, or use null to clear it when allowed. Omit to keep it.' },
  manual_models: { type: 'array', description: 'preview: replace this preset’s extra manual model options (up to 128 distinct targets). Omit to keep them, or use [] to clear.', items: targetObject },
  roles: { type: 'array', description: 'preview: replace this preset’s roles and direct level targets (up to 32 roles). Omit to keep them, or use [] to clear.',
    items: { type: 'object', additionalProperties: false, properties: roleFields } },
  capabilities: { type: 'array', description: 'preview: update only the supplied provider/model descriptions across all presets; legacy sources are read-only.',
    items: { type: 'object', additionalProperties: false, properties: capabilityFields } },
  preview_id: { type: 'string', description: 'apply: exact unexpired preview ID from this conversation; requires Full access or one-time approval.' },
};

function requestOf(args) {
  if (!args || ![Object.prototype, null].includes(Object.getPrototypeOf(args)) || Reflect.ownKeys(args).some(key => {
    const descriptor = Object.getOwnPropertyDescriptor(args, key);
    return typeof key !== 'string' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value');
  })) fail('INVALID_CONFIG_REQUEST', 'Expected plain configuration parameters.');
  const action = args?.action;
  if (!Object.hasOwn(ACTION_FIELDS, action) || Object.keys(args).some(key => key !== 'action' && !ACTION_FIELDS[action].includes(key))) {
    fail('INVALID_CONFIG_REQUEST', 'Use only the parameters for the selected configuration action.');
  }
  for (const key of ['preset_id', 'provider', 'query', 'preview_id', 'capability_provider', 'capability_model']) {
    const value = args[key];
    if (value !== undefined && (typeof value !== 'string' || !value || value.trim() !== value || value.length > 200 || /[\x00-\x1f\x7f]/.test(value))) {
      fail('INVALID_CONFIG_REQUEST', 'Invalid ' + key + '.');
    }
  }
  if (args.offset !== undefined && (!Number.isSafeInteger(args.offset) || args.offset < 0)) fail('INVALID_CONFIG_REQUEST', 'Invalid page offset.');
  if ((args.capability_provider === undefined) !== (args.capability_model === undefined)) {
    fail('INVALID_CONFIG_REQUEST', 'Inspect requires both capability_provider and capability_model to read legacy sources.');
  }
  if (action === 'preview') {
    if (!PREVIEW_FIELDS.some(key => Object.hasOwn(args, key)) ||
      ['roles', 'manual_models', 'capabilities'].some(key => Object.hasOwn(args, key) && !Array.isArray(args[key])) ||
      (Object.hasOwn(args, 'default_model') && args.default_model !== null && (typeof args.default_model !== 'object' || Array.isArray(args.default_model)))) {
      fail('INVALID_CONFIG_REQUEST', 'Preview requires roles, default_model, manual_models, or capabilities.');
    }
  }
  if (action === 'apply' && args.preview_id === undefined) fail('INVALID_CONFIG_REQUEST', 'Apply requires the exact preview_id.');
  return args;
}

function targetOf(sets, id = sets.activeConfigId) {
  const preset = sets.configs.find(row => row.id === id);
  if (!preset) fail('PRESET_NOT_FOUND', 'The exact preset ID does not exist; no fallback preset was selected.');
  return preset;
}

function roleChangesOf(before, after) {
  const old = new Map((before ?? []).map(role => [role.id, role]));
  const next = new Map((after ?? []).map(role => [role.id, role]));
  const orderBefore = [...old.keys()], orderAfter = [...next.keys()];
  const changed = [];
  for (const [id, role] of next) {
    const previous = old.get(id);
    if (!previous || isDeepStrictEqual(previous, role)) continue;
    const entry = { id };
    for (const field of ['name', 'description', 'handoff']) {
      const before = previous[field] ?? null, after = role[field] ?? null;
      if (before !== after) entry[field] = { before, after };
      else if (Object.hasOwn(previous, field) !== Object.hasOwn(role, field)) {
        entry[field] = { before, after, present: { before: Object.hasOwn(previous, field), after: Object.hasOwn(role, field) } };
      }
    }
    const levels = [];
    for (let index = 0; index < Math.max(previous.levels.length, role.levels.length); index++) {
      const oldLevel = previous.levels[index] ?? null, newLevel = role.levels[index] ?? null;
      if (!isDeepStrictEqual(oldLevel, newLevel)) levels.push({ level: index + 1, before: oldLevel, after: newLevel });
    }
    if (levels.length) entry.levels = levels;
    changed.push(entry);
  }
  return {
    added: [...next.values()].filter(role => !old.has(role.id)), changed,
    removed: [...old.values()].filter(role => !next.has(role.id)),
    ...(!isDeepStrictEqual(orderBefore, orderAfter) ? { order: { before: orderBefore, after: orderAfter } } : {}),
    ...((before === undefined) !== (after === undefined) ? { present: { before: before !== undefined, after: after !== undefined } } : {}),
  };
}

const presetSummary = ({ id, name }) => ({ id, name: name.trim() });
const modelKey = ({ provider, model }) => JSON.stringify([provider, model]);

// Large v6 collections can have 127 unused targets. Describe an exact edit
// without charging the approval budget twice for every unchanged target.
function manualDelta(before, after) {
  const positions = new Map(before.map((row, index) => [targetKey(row), index]));
  const retained = [], added = [];
  for (const [index, target] of after.entries()) {
    const key = targetKey(target);
    if (positions.has(key)) {
      retained.push(positions.get(key));
      positions.delete(key);
    } else added.push({ index, target });
  }
  const removed = Array.from(positions.values(), index => ({index, target: before[index]}));
  // Indices are zero-based. Added indices refer to the final array. The
  // remaining slots are filled in the listed order of original indices.
  return { removed, added, retainedInOrderByOriginalIndex: retained };
}

function presetChanges(before, after) {
  const changes = {};
  for (const key of ['defaultModel', 'manualModels']) {
    const hadField = Object.hasOwn(before, key), hasField = Object.hasOwn(after, key);
    if (!isDeepStrictEqual(before[key], after[key]) || hadField !== hasField) {
      changes[key] = { before: before[key] ?? null, after: after[key] ?? null,
        ...(hadField !== hasField ? { present: { before: hadField, after: hasField } } : {}) };
      if (key === 'manualModels' && before[key]?.length && after[key]?.length) {
        const delta = manualDelta(before[key], after[key]);
        if (JSON.stringify(delta).length < JSON.stringify(changes[key]).length) changes[key] = delta;
      }
    }
  }
  if (!isDeepStrictEqual(before.roles, after.roles)) changes.roles = roleChangesOf(before.roles, after.roles);
  return changes;
}

function relevantPresetIds(configs) {
  const uses = new Map();
  for (const preset of configs) {
    for (const route of configuredTargets(preset)) {
      const key = modelKey(route);
      if (!uses.has(key)) uses.set(key, new Set());
      uses.get(key).add(preset.id);
    }
  }
  return uses;
}

function migrationOf(raw, direct) {
  if (raw?.schemaVersion !== 6) return;
  return { fromSchemaVersion: 6, toSchemaVersion: 7, presets: direct.configs.map(presetSummary),
    note: 'The first approved save with actual changes migrates all presets to direct model targets, preserving legacy capability sources. Inspect and no-change previews do not migrate storage.' };
}

function inspectCapabilities(sets, args) {
  const rows = sets.capabilities ?? [];
  const offset = args.offset ?? 0;
  const summary = ({ sources, ...row }) => ({ ...row, sourceCount: sources?.length ?? 0,
    conflictingSources: new Set((sources ?? []).map(source => source.description ?? '')).size > 1 });
  if (args.capability_model !== undefined) {
    const { capability_provider: provider, capability_model: model } = args;
    const row = rows.find(row => row.provider === provider && row.model === model);
    const uses = relevantPresetIds(sets.configs).get(modelKey({ provider, model }));
    return { capability: row ? { ...summary(row), sources: (row.sources ?? []).slice(offset, offset + CAPABILITY_PAGE) } : null,
      affectedPresets: sets.configs.filter(preset => uses?.has(preset.id)).map(presetSummary),
      nextOffset: offset + CAPABILITY_PAGE < (row?.sources?.length ?? 0) ? offset + CAPABILITY_PAGE : null };
  }
  return { capabilities: rows.slice(offset, offset + CAPABILITY_PAGE).map(summary),
    totalCapabilities: rows.length, nextOffset: offset + CAPABILITY_PAGE < rows.length ? offset + CAPABILITY_PAGE : null };
}

function updateCapabilities(sets, next, input, changes) {
  // Validate untrusted rows before inspecting their contents or merging with
  // stored sources. Reject provenance fields even if supplied as undefined.
  const updates = normalizeConfigSets({ ...next, capabilities: input }).capabilities ?? [];
  if (input.some(row => Object.hasOwn(row, 'sources'))) fail('INVALID_CONFIG_REQUEST', 'Legacy capability sources are read-only.');
  const rows = new Map((sets.capabilities ?? []).map(row => [modelKey(row), row]));
  const beforeUses = relevantPresetIds(sets.configs), afterUses = relevantPresetIds(next.configs);
  const capabilityChanges = [];
  for (const update of updates) {
    const key = modelKey(update), old = rows.get(key);
    if (old ? old.description === update.description : update.description === '') continue;
    const { provider, model, description } = update;
    rows.set(key, old ? { ...old, description } : { provider, model, description });
    const affectedPresets = sets.configs.filter(({ id }) => beforeUses.get(key)?.has(id) || afterUses.get(key)?.has(id)).map(presetSummary);
    capabilityChanges.push({ provider, model, before: old?.description ?? null, after: description, affectedPresets });
  }
  if (capabilityChanges.length) {
    next.capabilities = [...rows.values()];
    changes.capabilities = capabilityChanges;
  }
}

function changedRoutes(before, after) {
  const routes = [];
  const changed = (old, target) => target && (!old || targetKey(old) !== targetKey(target));
  if (changed(before.defaultModel, after.defaultModel)) routes.push({ target: after.defaultModel, location: 'default model' });
  const manual = new Set((before.manualModels ?? []).map(targetKey));
  for (const [index, target] of (after.manualModels ?? []).entries()) {
    if (!manual.has(targetKey(target))) routes.push({ target, location: `manual model ${index + 1}` });
  }
  const roles = new Map((before.roles ?? []).map(role => [role.id, role.levels]));
  for (const role of after.roles ?? []) {
    for (const [index, target] of role.levels.entries()) {
      if (changed(roles.get(role.id)?.[index], target)) routes.push({ target, location: `role ${JSON.stringify(role.id)} level ${index + 1}` });
    }
  }
  return routes;
}

async function validateCatalog(llm, routes, signal) {
  if (!routes.length) return;
  const modelIdsByProvider = new Map();
  for (const { target: { provider, model } } of routes) {
    if (!modelIdsByProvider.has(provider)) modelIdsByProvider.set(provider, new Set());
    modelIdsByProvider.get(provider).add(model);
  }
  const catalog = await loadModelCatalog(llm, signal, { providerIds: modelIdsByProvider, modelIdsByProvider });
  const models = new Map(catalog.groups.map(group => [group.id, new Map(group.models.map(model => [model.id, model]))]));
  for (const { target: { provider, model, effort }, location } of routes) {
    const match = models.get(provider)?.get(model);
    if (!match) fail('CONFIG_ROUTE_UNAVAILABLE', `Could not verify the exact provider and model for ${location} in the live catalog.`);
    const efforts = match.reasoning?.efforts ?? [];
    if (effort === null ? efforts.length !== 0 : !efforts.some(level => level.id === effort)) {
      fail('CONFIG_EFFORT_UNAVAILABLE', `The ${location} does not use an exact advertised effort for that model.`);
    }
  }
}

export class SessionConfig {
  #previews = new WeakMap();
  #closed = false;
  #lifetime = new AbortController();

  constructor({ llm, getSettings, getApproval, getNamespace, readLiveUi, assertCaller, now = Date.now, identity = value => value, accessMode = () => undefined }) {
    Object.assign(this, { llm, getSettings, getApproval, getNamespace, readLiveUi, assertCaller, now, identity, accessMode });
  }

  close() { this.#closed = true; this.#lifetime.abort(); this.#previews = new WeakMap(); }

  #admit(exec, signal) {
    if (this.#closed) fail('CONFIG_TOOL_UNAVAILABLE', 'The configuration tool has been unloaded.');
    this.assertCaller(exec);
    signal.throwIfAborted();
  }

  #read(settings = this.getSettings()) {
    const ns = this.getNamespace();
    if (!ns || typeof settings?.describe !== 'function' || typeof settings?.mutate !== 'function' || settings.writable === false) {
      fail('CONFIG_TOOL_UNAVAILABLE', 'The profile does not provide the native Settings form and revisioned save for this plugin.');
    }
    let form;
    try { form = settings.describe({ redactSecrets: true }).find(row => row.ns === ns); }
    catch { fail('CONFIG_TOOL_UNAVAILABLE', 'Could not read the profile Settings form.'); }
    const schema = form?.schema;
    const fields = schema?.refs?.[schema.uid]?.dict ?? schema?.dict;
    if (!Number.isSafeInteger(form?.revision) || form.revision < 0 || form.applies !== 'live' ||
      !form.value || typeof form.value !== 'object' || !fields || !Object.hasOwn(fields, 'ui')) {
      fail('CONFIG_TOOL_UNAVAILABLE', 'No live revisioned Settings form was found for this plugin.');
    }
    // value is effective; user is the writable override. Never replace a
    // hidden preset collection (or its archived sources) with another layer.
    // A base-only value is a valid starting point for the first override.
    const effective = form.value.ui, override = form.user?.ui;
    const raw = override === undefined ? effective : override;
    const normalized = normalizeConfigSets(raw); // Inspect descriptors before cloning.
    const live = this.readLiveUi();
    if ((override !== undefined && (effective === undefined || !isDeepStrictEqual(normalized, normalizeConfigSets(effective)))) ||
        !isDeepStrictEqual(live, effective)) {
      fail('CONFIG_LAYER_MISMATCH', 'The saved presets and live configuration differ. Check the configuration layers before editing; nothing was written.');
    }
    return { settings, ns, revision: form.revision, raw: structuredClone(raw), hasOverride: override !== undefined };
  }

  #assertUnchanged(base) {
    const current = this.#read();
    if (this.identity(current.settings) !== this.identity(base.settings) || current.ns !== base.ns || current.revision !== base.revision ||
        current.hasOverride !== base.hasOverride || !isDeepStrictEqual(current.raw, base.raw)) {
      fail('CONFIG_PREVIEW_STALE', 'Settings changed after the preview. Read the preset and prepare a new preview; nothing was written.');
    }
  }

  async execute(rawArgs, exec) {
    const signal = exec?.signal ? AbortSignal.any([exec.signal, this.#lifetime.signal]) : this.#lifetime.signal;
    this.#admit(exec, signal);
    const args = requestOf(rawArgs);
    const agent = exec.agent;
    if (args.action === 'catalog') {
      const catalog = await loadModelCatalog(this.llm, signal, { providerIds: args.provider ? new Set([args.provider]) : undefined });
      this.#admit(exec, signal);
      const query = args.query?.toLowerCase();
      const matches = catalog.groups.flatMap(group => group.models.filter(model => !query || model.id.toLowerCase().includes(query) || model.name.toLowerCase().includes(query))
        .map(model => ({ provider: group.id, providerName: group.name, model: model.id, name: model.name,
          efforts: model.reasoning?.efforts.length ? model.reasoning.efforts : [{ id: null }], defaultEffort: model.reasoning?.defaultEffort ?? null })));
      const offset = args.offset ?? 0;
      return { action: 'catalog', models: matches.slice(offset, offset + CATALOG_PAGE), total: matches.length,
        nextOffset: offset + CATALOG_PAGE < matches.length ? offset + CATALOG_PAGE : null, failures: catalog.failures };
    }
    if (args.action === 'apply') return this.#apply(args.preview_id, exec, signal);
    const base = this.#read();
    const sets = toDirectConfig(base.raw);
    const preset = targetOf(sets, args.preset_id);
    const target = presetSummary(preset), migration = migrationOf(base.raw, sets);
    const migrationInfo = migration ? { migration } : {};
    if (args.action === 'inspect') return { action: 'inspect', revision: base.revision, activePresetId: sets.activeConfigId,
      schemaVersion: sets.schemaVersion, storedSchemaVersion: base.raw?.schemaVersion ?? null, enabled: sets.enabled ?? false,
      presets: sets.configs.map(presetSummary), preset: { ...preset, name: target.name }, ...inspectCapabilities(sets, args), ...migrationInfo };

    this.#previews.delete(agent);
    const proposed = { ...preset };
    const fields = [['roles', 'roles'], ['default_model', 'defaultModel'], ['manual_models', 'manualModels']]
      .filter(([key]) => Object.hasOwn(args, key));
    for (const [key, field] of fields) {
      if (key === 'default_model' && args[key] === null) delete proposed[field];
      else proposed[field] = args[key];
    }
    const next = { ...sets, configs: sets.configs.map(row => row.id === preset.id ? proposed : row) };
    // Adopt only submitted fields from the detached, validated projection. An
    // ordinary v7 edit must not normalize unrelated raw storage fields.
    const replacement = targetOf(normalizeConfigSets(next), preset.id);
    for (const [, field] of fields) if (Object.hasOwn(proposed, field)) proposed[field] = replacement[field];
    const changes = presetChanges(preset, proposed);
    if (Object.hasOwn(args, 'capabilities')) updateCapabilities(sets, next, args.capabilities, changes);
    if (!Object.keys(changes).length) {
      return { action: 'preview', state: 'no-change', target, changes, ...migrationInfo };
    }
    normalizeConfigSets(next); // Check the combined capability library, not only the update batch.
    const scope = [
      `保存委派配置的一次性变更；所选预设为 ${JSON.stringify(target.name)} (${target.id})；不切换预设、不修改开关或配额。`,
      changes.capabilities ? '能力说明由预设全局共享；受影响的预设随各条说明列出。' : '',
      migration ? '此保存同时将全部旧预设迁移至 v7 直接选模，保留旧能力说明来源。' : '',
    ].join('');
    const reason = `${scope}\n${JSON.stringify({ ...changes, ...migrationInfo })}`;
    if (Buffer.byteLength(reason, 'utf8') > 16384) fail('CONFIG_PREVIEW_TOO_LARGE', 'The exact approval summary is too large. Split the edits into smaller changes or use Settings.');
    const pending = {};
    this.#previews.set(agent, pending);
    const routes = changedRoutes(preset, proposed);
    await validateCatalog(this.llm, routes, signal);
    this.#admit(exec, signal);
    if (this.#previews.get(agent) !== pending) fail('CONFIG_PREVIEW_STALE', 'A newer preview replaced this request.');
    this.#assertUnchanged(base);
    const id = randomUUID();
    const affectedIds = new Set((changes.capabilities ?? []).flatMap(change => change.affectedPresets).map(({ id }) => id));
    const impact = changes.capabilities ? { affectedPresets: sets.configs.filter(({ id }) => affectedIds.has(id)).map(presetSummary) } : {};
    this.#previews.set(agent, { id, base, reason, target, next, routes, migrationInfo, impact, expiresAt: this.now() + PREVIEW_TTL_MS });
    return structuredClone({ action: 'preview', state: 'not-saved', previewId: id, target, changes, ...migrationInfo, ...impact, expiresInSeconds: PREVIEW_TTL_MS / 1000 });
  }

  async #apply(id, exec, signal) {
    const plan = this.#previews.get(exec.agent);
    if (!plan || plan.id !== id || plan.expiresAt <= this.now()) fail('CONFIG_PREVIEW_REQUIRED', 'This conversation has no matching unexpired preview.');
    this.#previews.delete(exec.agent); // One attempt, including rejection, conflict or an unknown write result.
    this.#assertUnchanged(plan.base);
    const full = this.accessMode(exec.agent) === 'danger-full-access';
    const approval = full ? undefined : this.getApproval();
    if ((!full && typeof approval?.request !== 'function') || typeof exec.token !== 'symbol' || typeof exec.callId !== 'string' || !exec.callId) {
      fail('CONFIG_APPROVAL_UNAVAILABLE', 'A native tool execution and Full access or one-time approval are required.');
    }
    const approvalSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, plan.expiresAt - this.now()))]);
    if (!full) {
      let decision;
      try { decision = await approval.request({ agent: exec.agent, toolName: TOOL, callId: exec.callId, reason: plan.reason, signal: approvalSignal }); }
      catch { fail('CONFIG_APPROVAL_UNAVAILABLE', 'DSH did not confirm the approval; nothing was written.'); }
      this.#admit(exec, approvalSignal);
      if (decision !== 'allowed-once' || this.identity(this.getApproval()) !== this.identity(approval)) fail('CONFIG_NOT_APPROVED', 'DSH did not grant one-time approval; nothing was written.');
    }
    await validateCatalog(this.llm, plan.routes, approvalSignal);
    this.#admit(exec, approvalSignal);
    this.#assertUnchanged(plan.base);
    if (full ? this.accessMode(exec.agent) !== 'danger-full-access' : this.identity(this.getApproval()) !== this.identity(approval)) {
      fail('CONFIG_NOT_APPROVED', 'Host authorization changed; nothing was written.');
    }
    if (plan.expiresAt <= this.now()) fail('CONFIG_PREVIEW_REQUIRED', 'Preview expired before the write. Prepare a new preview; nothing was written.');
    const { settings, ns, revision } = plan.base;
    try { await settings.mutate(ns, [{ op: 'set', path: ['ui'], value: plan.next }], revision); }
    catch (error) {
      if (error?.code === 'SETTINGS_CONFLICT') fail('CONFIG_PREVIEW_STALE', 'Settings changed before the write. Nothing was overwritten; prepare a new preview.');
      if (error?.code === 'CONFIG_BUSY') fail('CONFIG_BUSY', 'Routing is busy. Nothing was written; prepare a new preview after it settles.');
      fail('CONFIG_SAVE_UNVERIFIED', 'The save was not verified. Inspect the preset before deciding what to do; do not retry automatically.');
    }
    try {
      const receipt = this.#read();
      if (this.identity(receipt.settings) !== this.identity(settings) || receipt.revision <= revision || !isDeepStrictEqual(receipt.raw, plan.next) ||
        !isDeepStrictEqual(this.readLiveUi(), plan.next)) throw Error();
      return { action: 'apply', state: 'saved', target: plan.target, revision: receipt.revision, ...plan.migrationInfo, ...plan.impact };
    } catch {
      fail('CONFIG_SAVE_UNVERIFIED', 'The write returned without a verified live Settings receipt. Inspect before retrying.');
    }
  }
}
