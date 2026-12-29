import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assertConfigData, configuredTargets, isConfigId, normalizeConfigSets, poolDraft, targetKey, toDirectConfig,
  POOL_BILLING, POOL_COST, POOL_PREFERENCES } from './config.js';
import { fail } from './errors.js';
import { loadModelCatalog } from './model-catalog.js';
import { authorized } from './policy.js';

const TOOL = 'delegation_config';
const PREVIEW_TTL_MS = 15 * 60 * 1000;
const REVIEW_TTL_MS = 5 * 60 * 1000;
const CATALOG_PAGE = 50;
const CAPABILITY_PAGE = 20;
const CLASSIC_FIELDS = { roles: 'roles', default_model: 'defaultModel', manual_models: 'manualModels' };
const PREVIEW_FIELDS = [...Object.keys(CLASSIC_FIELDS), 'pool', 'create_pool', 'capabilities', 'activate_preset_id', 'routing_enabled'];
const ACTION_FIELDS = {
  inspect: ['preset_id', 'capability_provider', 'capability_model', 'offset'], catalog: ['provider', 'query', 'offset'],
  preview: ['preset_id', ...PREVIEW_FIELDS], apply: ['preview_id'], review: ['preview_id'],
};

const modelFields = {
  provider: { type: 'string', required: true }, model: { type: 'string', required: true },
};
const targetFields = {
  ...modelFields,
  effort: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true, description: 'Exact advertised effort, or null only for a model with no configurable effort.' },
};
const targetObject = { type: 'object', additionalProperties: false, properties: targetFields };
const capabilityFields = {
  ...modelFields,
  description: { type: 'string', description: 'User note, up to 1000 characters. Required before v8. Empty clears; omitted layers stay unchanged.' },
  generated: { type: 'string', description: 'v8: reviewed generated description, up to 1000 characters.' },
  basis: { type: 'string', description: 'v8: summary of supporting sources, up to 500 characters.' },
};
const poolFields = {
  targets: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
    ...targetFields,
    enabled: { type: 'boolean', description: 'Default true. Keep excluded options explicitly false.' },
    billing: { type: 'string', enum: [...POOL_BILLING] }, cost: { type: 'string', enum: [...POOL_COST] },
    note: { type: 'string', description: 'Up to 500 characters.' },
    pricing: { type: 'object', additionalProperties: false, description: 'Nonnegative per-million token prices; three uppercase currency letters.', properties: {
      currency: { type: 'string', required: true }, input: { type: 'number', required: true }, output: { type: 'number', required: true },
      cacheRead: { type: 'number' }, cacheWrite: { type: 'number' },
    } },
  } } },
  preference: { type: 'string', enum: [...POOL_PREFERENCES], required: true },
  instruction: { type: 'string', description: 'Up to 500 characters.' },
  experience: { type: 'boolean', description: 'Default false.' },
  retentionDays: { type: 'integer', description: '1–365 days; default 90.' },
};
const createPoolFields = {
  id: { type: 'string', required: true, description: 'New unique preset ID.' },
  name: { type: 'string', required: true, description: 'New unique preset name.' },
  source_ids: { type: 'array', required: true, items: { type: 'string' }, description: 'Exact source preset IDs to copy or merge; [] for a blank pool.' },
};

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
  pool: { type: 'object', additionalProperties: false, properties: poolFields,
    description: 'preview: replace a complete existing v8 pool. Inspect first. Expanding scope requires explicit approval even with Full access.' },
  create_pool: { type: 'object', additionalProperties: false, properties: createPoolFields,
    description: 'preview: add a separate pool (inactive unless explicitly selected). Omit preset_id, pool and classic fields.' },
  activate_preset_id: { type: 'string', description: 'preview: switch to this exact preset ID. Use the new ID with create_pool for atomic creation and activation.' },
  routing_enabled: { type: 'boolean', description: 'preview: set profile routing for new delegations. Omit to preserve.' },
  capabilities: { type: 'array', description: 'preview: update supplied provider/model layers across all presets. Legacy sources are read-only.',
    items: { type: 'object', additionalProperties: false, properties: capabilityFields } },
  preview_id: { type: 'string', description: 'review: wait up to 5 minutes for manual save in this chat. apply: native approval/Full access. Both consume one unexpired preview from this conversation.' },
};

function requestOf(args) {
  if (!args || ![Object.prototype, null].includes(Object.getPrototypeOf(args)) || Reflect.ownKeys(args).some(key => {
    const descriptor = Object.getOwnPropertyDescriptor(args, key);
    return typeof key !== 'string' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value');
  })) fail('INVALID_CONFIG_REQUEST', 'Expected plain configuration parameters.');
  const action = args?.action;
  if (typeof action !== 'string' || !Object.hasOwn(ACTION_FIELDS, action) || Object.keys(args).some(key => key !== 'action' && !ACTION_FIELDS[action].includes(key))) {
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
    assertConfigData(args);
    const create = Object.hasOwn(args, 'create_pool'), replace = Object.hasOwn(args, 'pool');
    if (!PREVIEW_FIELDS.some(key => Object.hasOwn(args, key)) ||
      ['roles', 'manual_models', 'capabilities'].some(key => Object.hasOwn(args, key) && !Array.isArray(args[key])) ||
      (Object.hasOwn(args, 'default_model') && args.default_model !== null && (typeof args.default_model !== 'object' || Array.isArray(args.default_model)))) {
      fail('INVALID_CONFIG_REQUEST', 'Preview requires a preset or capability change.');
    }
    if ((create || replace) && Object.keys(CLASSIC_FIELDS).some(key => Object.hasOwn(args, key))) {
      fail('INVALID_CONFIG_REQUEST', 'Pool and classic routing fields cannot be combined.');
    }
    const spec = args.create_pool;
    if (create && (replace || Object.hasOwn(args, 'preset_id') || !spec || typeof spec !== 'object' || Array.isArray(spec) ||
      Object.keys(spec).some(key => !Object.hasOwn(createPoolFields, key)) || !Array.isArray(spec.source_ids))) {
      fail('INVALID_CONFIG_REQUEST', 'Create a separate pool with just id, name and source_ids; do not select a preset to replace.');
    }
    if ((Object.hasOwn(args, 'routing_enabled') && typeof args.routing_enabled !== 'boolean') ||
        (Object.hasOwn(args, 'activate_preset_id') && (!isConfigId(args.activate_preset_id) ||
          (create && args.activate_preset_id !== spec.id) || (args.preset_id !== undefined && args.preset_id !== args.activate_preset_id)))) {
      fail('INVALID_CONFIG_REQUEST', 'Use one exact activation target (the new pool ID when creating) and a boolean routing_enabled.');
    }
  }
  if (['apply', 'review'].includes(action) && args.preview_id === undefined) fail('INVALID_CONFIG_REQUEST', 'Supply the exact preview_id.');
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

// Avoid repeating unchanged targets in the approval budget. An edit to any
// metadata (especially enabled) must show both the old and new record.
function targetDelta(before, after) {
  const positions = new Map(before.map((row, index) => [targetKey(row), index]));
  const retained = [], added = [];
  for (const [index, target] of after.entries()) {
    const key = targetKey(target);
    if (positions.has(key) && isDeepStrictEqual(before[positions.get(key)], target)) {
      retained.push(positions.get(key));
      positions.delete(key);
    } else added.push({ index, target });
  }
  const removed = Array.from(positions.values(), index => ({index, target: before[index]}));
  // Indices are zero-based. Added indices refer to the final array. The
  // remaining slots are filled in the listed order of original indices.
  return { removed, added, retainedInOrderByOriginalIndex: retained };
}

function fieldChanges(before, after, fields) {
  const changes = {};
  for (const key of fields) {
    const hadField = Object.hasOwn(before, key), hasField = Object.hasOwn(after, key);
    if (!isDeepStrictEqual(before[key], after[key]) || hadField !== hasField) {
      changes[key] = { before: before[key] ?? null, after: after[key] ?? null,
        ...(hadField !== hasField ? { present: { before: hadField, after: hasField } } : {}) };
      if ((key === 'manualModels' || key === 'targets') && before[key]?.length && after[key]?.length) {
        const delta = targetDelta(before[key], after[key]);
        if (JSON.stringify(delta).length < JSON.stringify(changes[key]).length) changes[key] = delta;
      }
    }
  }
  return changes;
}

function preparePreset(sets, args) {
  // Validate the *final* combination, not a transient enabled/empty selection.
  const selection = { activeConfigId: args.activate_preset_id ?? sets.activeConfigId };
  if (args.routing_enabled !== undefined && args.routing_enabled !== (sets.enabled ?? false)) selection.enabled = args.routing_enabled;
  if (args.create_pool) {
    const { id, name, source_ids } = args.create_pool;
    const copy = { id, name, pool: poolDraft(sets, source_ids) };
    const next = { ...sets, ...selection, schemaVersion: 8, configs: [...sets.configs, copy] };
    const proposed = normalizeConfigSets(next).configs.at(-1);
    next.configs[next.configs.length - 1] = proposed;
    return { before: {}, proposed, next, changes: { createPool: { sourceIds: [...source_ids], preset: proposed } } };
  }

  const before = targetOf(sets, args.preset_id ?? args.activate_preset_id), proposed = { ...before };
  const fields = Object.entries(CLASSIC_FIELDS).filter(([key]) => Object.hasOwn(args, key));
  if (Object.hasOwn(args, 'pool')) {
    if (!before.pool) fail('INVALID_CONFIG_REQUEST', 'Use create_pool to copy a classic preset. In-place conversion is not allowed.');
    proposed.pool = structuredClone(args.pool);
  }
  if (before.pool && fields.length) fail('INVALID_CONFIG_REQUEST', 'Classic fields cannot edit a model pool.');
  for (const [key, field] of fields) {
    if (key === 'default_model' && args[key] === null) delete proposed[field];
    else proposed[field] = args[key];
  }
  const next = { ...sets, ...selection, configs: sets.configs.map(row => row.id === before.id ? proposed : row) };
  // Validate the whole document, but never materialize defaults in an untouched
  // field. Preserve sparse pool metadata so the approval delta stays exact.
  const validated = targetOf(normalizeConfigSets(next), before.id);
  for (const [, field] of fields) if (Object.hasOwn(proposed, field)) proposed[field] = validated[field];
  const changes = fieldChanges(before, proposed, ['defaultModel', 'manualModels']);
  if (!isDeepStrictEqual(before.roles, proposed.roles)) changes.roles = roleChangesOf(before.roles, proposed.roles);
  if (!isDeepStrictEqual(before.pool, proposed.pool)) {
    if (isDeepStrictEqual(targetOf(normalizeConfigSets(sets), before.id).pool, validated.pool)) proposed.pool = before.pool;
    else changes.pool = fieldChanges(before.pool, proposed.pool, Object.keys(poolFields));
  }
  return { before, proposed, next, changes };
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

function migrationOf(raw, direct, create, activate) {
  if (create && raw?.schemaVersion !== 8) {
    return { fromSchemaVersion: raw?.schemaVersion ?? null, toSchemaVersion: 8, presets: direct.configs.map(presetSummary),
      note: (activate ? 'The new pool becomes the selected preset.' : 'The new pool is inactive.') + ' Existing presets, v6 targets and source descriptions are preserved in direct form.' };
  }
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
  const rows = new Map((sets.capabilities ?? []).map(row => [modelKey(row), row]));
  // requestOf has checked all descriptors. Fill only an omitted handwritten
  // layer on a v8 partial update, then validate before merging archived data.
  const supplied = next.schemaVersion !== 8 ? input : input.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.hasOwn(row, 'description') ||
      (row.generated === undefined && row.basis === undefined)) return row;
    return { ...row, description: rows.get(modelKey(row))?.description ?? '' };
  });
  const updates = normalizeConfigSets({ ...next, capabilities: supplied }).capabilities;
  if (input.some(row => Object.hasOwn(row, 'sources'))) fail('INVALID_CONFIG_REQUEST', 'Legacy capability sources are read-only.');
  const beforeUses = relevantPresetIds(sets.configs), afterUses = relevantPresetIds(next.configs);
  const capabilityChanges = [];
  for (const update of updates) {
    const key = modelKey(update), old = rows.get(key);
    const { provider, model, description } = update;
    const merged = { ...old, ...update };
    if (!old && !description && !merged.generated && !merged.basis) continue;
    const layers = fieldChanges(old ?? {}, merged, ['generated', 'basis']);
    if ((old?.description ?? '') === description && !Object.keys(layers).length) continue;
    rows.set(key, merged);
    const affectedPresets = next.configs.filter(({ id }) => beforeUses.get(key)?.has(id) || afterUses.get(key)?.has(id)).map(presetSummary);
    capabilityChanges.push({ provider, model, before: old?.description ?? null, after: description, ...layers, affectedPresets });
  }
  if (capabilityChanges.length) {
    next.capabilities = [...rows.values()];
    changes.capabilities = capabilityChanges;
  }
}

function changedRoutes(before, after) {
  const routes = [];
  if (after.pool) {
    const allowed = new Set(configuredTargets(before).map(targetKey));
    for (const [index, target] of after.pool.targets.entries()) {
      if (target.enabled !== false && !allowed.has(targetKey(target))) routes.push({ target, location: `pool target ${index + 1}` });
    }
    return routes;
  }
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

// A preview ID or Full access is not evidence of user consent. Explain the
// effective grants explicitly, including defaults restored by omitted fields.
function poolGrants(before, after, routes, activate) {
  const grants = [];
  if (!after) return grants;
  if (!before) grants.push({ kind: 'create', activate: !!activate });
  if (routes.length) grants.push({ kind: 'allow', count: routes.length });
  if (after.experience && !before?.experience) grants.push({ kind: 'experience' });
  const prior = before?.retentionDays ?? 90, next = after.retentionDays ?? 90;
  if (next > prior) grants.push({ kind: 'retention', before: prior, after: next });
  return grants;
}

function grantReason(item) {
  switch (item.kind) {
    case 'create': return item.activate ? '新增模型池并设为当前，保留已有预设。' : '新增未激活的模型池，保留已有预设。';
    case 'allow': return `池内新增或解禁 ${item.count} 个模型与推理档位组合。`;
    case 'experience': return '开启模型池经验记录。';
    case 'retention': return `经验留存期从 ${item.before} 天延长到 ${item.after} 天。`;
    case 'routing': return `当前预设 ${item.from} → ${item.to}；路由${item.before ? '开' : '关'} → ${item.after ? '开' : '关'}，只影响后续委派。`;
  }
}

function selectionOf(sets) {
  const active = targetOf(sets);
  return { ...presetSummary(active), enabled: sets.enabled ?? false, mode: active.pool ? 'pool' : 'classic',
    ...(active.pool ? { preference: active.pool.preference, experience: active.pool.experience, retentionDays: active.pool.retentionDays,
      ...(active.pool.instruction ? { instruction: active.pool.instruction } : {}) } : { defaultModel: active.defaultModel ?? null }),
    targets: configuredTargets(active) };
}

function checkAccess(readAuthorization, agent, targets) {
  if (!targets.length) return;
  let allowed;
  try { allowed = readAuthorization(agent); }
  catch { fail('AUTHORIZATION_UNAVAILABLE', 'Cannot verify native selection permission. Nothing was written.'); }
  const index = targets.findIndex(target => !authorized(target, allowed));
  if (index !== -1) fail('CONFIG_ROUTE_UNAUTHORIZED', `Native selection does not authorize active combination ${index + 1}. Nothing was written.`);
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

  constructor({ llm, getSettings, getApproval, getNamespace, readLiveUi, assertCaller, readAuthorization, verifyRouting, reviews,
    now = Date.now, identity = value => value, accessMode = () => undefined }) {
    Object.assign(this, { llm, getSettings, getApproval, getNamespace, readLiveUi, assertCaller, readAuthorization, verifyRouting,
      reviews, now, identity, accessMode });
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
    if (args.action === 'review') return this.#review(args.preview_id, exec, signal);
    const base = this.#read();
    const sets = toDirectConfig(base.raw);
    const migration = migrationOf(base.raw, sets, args.create_pool, args.activate_preset_id);
    const migrationInfo = migration ? { migration } : {};
    if (args.action === 'inspect') {
      const preset = targetOf(sets, args.preset_id);
      return { action: 'inspect', revision: base.revision, activePresetId: sets.activeConfigId,
        schemaVersion: sets.schemaVersion, storedSchemaVersion: base.raw?.schemaVersion ?? null, enabled: sets.enabled ?? false,
        presets: sets.configs.map(presetSummary), preset: { ...preset, ...presetSummary(preset) }, ...inspectCapabilities(sets, args), ...migrationInfo };
    }

    this.reviews?.supersede(agent);
    this.#previews.delete(agent);
    const { before, proposed, next, changes } = preparePreset(sets, args);
    const target = presetSummary(proposed);
    if (sets.activeConfigId !== next.activeConfigId || (sets.enabled ?? false) !== (next.enabled ?? false)) {
      changes.routing = { before: selectionOf(normalizeConfigSets(sets)), after: selectionOf(normalizeConfigSets(next)) };
    }
    if (Object.hasOwn(args, 'capabilities')) updateCapabilities(sets, next, args.capabilities, changes);
    if (!Object.keys(changes).length) {
      return { action: 'preview', state: 'no-change', target, changes, ...migrationInfo };
    }
    normalizeConfigSets(next); // Check the combined capability library, not only the update batch.
    const edits = changedRoutes(before, proposed);
    const grants = poolGrants(before.pool, proposed.pool, edits, args.activate_preset_id);
    const active = changes.routing?.after;
    const targets = active?.enabled ? active.targets : [];
    const routes = [...edits, ...targets.map((target, i) => ({ target, location: `active combination ${i + 1}` }))];
    if (active) grants.push({ kind: 'routing', from: sets.activeConfigId, to: active.id, before: sets.enabled ?? false, after: active.enabled });
    const requiresUserApproval = grants.length > 0;
    const scope = [
      `保存委派配置的一次性变更；所选预设为 ${JSON.stringify(target.name)} (${target.id})；` + (active ? '不修改配额。' : '不切换预设、不修改全局开关或配额。'),
      ...grants.map(grantReason),
      changes.capabilities ? '能力说明由预设全局共享；受影响的预设随各条说明列出。' : '',
      migration ? `此保存同时迁移至 v${migration.toSchemaVersion}，保留旧预设的选模映射和能力说明来源。` : '',
    ].join('');
    const reason = `${scope}\n${JSON.stringify({ ...changes, ...migrationInfo })}`;
    if (Buffer.byteLength(reason, 'utf8') > 16384) fail('CONFIG_PREVIEW_TOO_LARGE', 'The exact approval summary is too large. Split the edits into smaller changes or use Settings.');
    const pending = {};
    this.#previews.set(agent, pending);
    checkAccess(this.readAuthorization, agent, targets);
    await validateCatalog(this.llm, routes, signal);
    this.#admit(exec, signal);
    if (this.#previews.get(agent) !== pending) fail('CONFIG_PREVIEW_STALE', 'A newer preview replaced this request.');
    this.#assertUnchanged(base);
    const id = randomUUID();
    const affectedIds = new Set((changes.capabilities ?? []).flatMap(change => change.affectedPresets).map(({ id }) => id));
    const impact = changes.capabilities ? { affectedPresets: next.configs.filter(({ id }) => affectedIds.has(id)).map(presetSummary) } : {};
    const preview = { action: 'preview', state: 'not-saved', previewId: id, target, changes, ...migrationInfo, ...impact,
      ...(requiresUserApproval ? { requiresUserApproval, grants } : {}), expiresInSeconds: PREVIEW_TTL_MS / 1000,
      ...(this.reviews ? { reviewMaxSeconds: REVIEW_TTL_MS / 1000 } : {}) };
    this.#previews.set(agent, { id, base, reason, target, next, routes, targets, migrationInfo, impact, requiresUserApproval,
      preview: structuredClone(preview), expiresAt: this.now() + PREVIEW_TTL_MS });
    return structuredClone(preview);
  }

  #consume(id, exec) {
    const plan = this.#previews.get(exec.agent);
    if (!plan || plan.id !== id || plan.expiresAt <= this.now()) fail('CONFIG_PREVIEW_REQUIRED', 'This conversation has no matching unexpired preview.');
    this.#previews.delete(exec.agent); // One attempt, including rejection, conflict or an unknown write result.
    this.#assertUnchanged(plan.base);
    return plan;
  }

  #review(id, exec, signal) {
    if (!this.reviews || typeof exec.token !== 'symbol' || typeof exec.callId !== 'string' || !exec.callId) {
      fail('CONFIG_REVIEW_UNAVAILABLE', 'No live owner Settings card is available. No changes were made.');
    }
    const plan = this.#consume(id, exec);
    // The tool only stages a form and observes its outcome. No tool argument
    // can submit the form. A fresh owner RPC must perform the actual write.
    return this.reviews.open(exec.agent, exec.callId, plan.preview, Math.min(plan.expiresAt - this.now(), REVIEW_TTL_MS), signal,
      (ownerSignal, assertOwner) => this.#commit(plan, exec, ownerSignal, assertOwner));
  }

  async #apply(id, exec, signal) {
    const plan = this.#consume(id, exec);
    const full = !plan.requiresUserApproval && this.accessMode(exec.agent) === 'danger-full-access';
    const approval = full ? undefined : this.getApproval();
    if ((!full && typeof approval?.request !== 'function') || typeof exec.token !== 'symbol' || typeof exec.callId !== 'string' || !exec.callId) {
      fail('CONFIG_APPROVAL_UNAVAILABLE', plan.requiresUserApproval ? 'Explicit user approval is required for this change. Use Settings instead.' :
        'A native tool execution and Full access or one-time approval are required.');
    }
    const approvalSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, plan.expiresAt - this.now()))]);
    if (!full) {
      let decision;
      try { decision = await approval.request({ agent: exec.agent, toolName: TOOL, callId: exec.callId, reason: plan.reason, signal: approvalSignal }); }
      catch { fail('CONFIG_APPROVAL_UNAVAILABLE', 'DSH did not confirm the approval; nothing was written.'); }
      this.#admit(exec, approvalSignal);
      if (decision !== 'allowed-once' || this.identity(this.getApproval()) !== this.identity(approval)) fail('CONFIG_NOT_APPROVED', 'DSH did not grant one-time approval; nothing was written.');
    }
    return this.#commit(plan, exec, approvalSignal, () => {
      if (full ? this.accessMode(exec.agent) !== 'danger-full-access' : this.identity(this.getApproval()) !== this.identity(approval)) {
        fail('CONFIG_NOT_APPROVED', 'Host authorization changed; nothing was written.');
      }
    });
  }

  async #commit(plan, exec, signal, assertAuthority) {
    this.#admit(exec, signal);
    this.#assertUnchanged(plan.base);
    await validateCatalog(this.llm, plan.routes, signal);
    this.#admit(exec, signal);
    this.#assertUnchanged(plan.base);
    checkAccess(this.readAuthorization, exec.agent, plan.targets);
    assertAuthority();
    signal.throwIfAborted();
    if (plan.expiresAt <= this.now()) fail('CONFIG_PREVIEW_REQUIRED', 'Preview expired before the write. Prepare a new preview; nothing was written.');
    const { settings, ns, revision } = plan.base;
    try { await settings.mutate(ns, [{ op: 'set', path: ['ui'], value: structuredClone(plan.next) }], revision); }
    catch (error) {
      if (error?.code === 'SETTINGS_CONFLICT') fail('CONFIG_PREVIEW_STALE', 'Settings changed before the write. Nothing was overwritten; prepare a new preview.');
      if (error?.code === 'CONFIG_BUSY') fail('CONFIG_BUSY', 'Routing is busy. Nothing was written; prepare a new preview after it settles.');
      fail('CONFIG_SAVE_UNVERIFIED', 'The save was not verified. Inspect the preset before deciding what to do; do not retry automatically.');
    }
    let receipt;
    try {
      receipt = this.#read();
      if (receipt.ns !== ns || this.identity(receipt.settings) !== this.identity(settings) || receipt.revision <= revision || !isDeepStrictEqual(receipt.raw, plan.next) ||
        !isDeepStrictEqual(this.readLiveUi(), plan.next)) throw Error();
    } catch {
      fail('CONFIG_SAVE_UNVERIFIED', 'The write returned without a verified live Settings receipt. Inspect before retrying.');
    }
    const result = { action: 'apply', state: 'saved', target: plan.target, revision: receipt.revision, ...plan.migrationInfo, ...plan.impact };
    if (this.verifyRouting || plan.preview.changes.routing) {
      result.routing = { state: 'unverified', activePresetId: plan.next.activeConfigId, enabled: plan.next.enabled ?? false };
      try { Object.assign(result.routing, this.verifyRouting(exec.agent, plan.next)); } catch { /* Saved is distinct from active. */ }
    }
    return result;
  }
}
