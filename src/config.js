const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_CONFIGS = 32;
const MAX_SOURCES = MAX_CONFIGS * 128;
export const MAX_LEVELS = 8;
export const isConfigId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value);
export const isLevel = value => Number.isSafeInteger(value) && value >= 1 && value <= MAX_LEVELS;

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'INVALID_CONFIG' });
}
function plain(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid(label + ' must be a plain object');
}
// Inspect every descriptor, including inactive presets, before reading any value.
function safeData(value, depth = 0, seen = new Set(), budget = { nodes: 0 }) {
  // A full collection can contain 8192 levels and 4096 archived v6 notes.
  if (++budget.nodes > 150000 || depth > 32) invalid('Stored configuration exceeds structural limits');
  if (value === null || ['boolean', 'undefined'].includes(typeof value)) return;
  if (typeof value === 'string') {
    if (value.length > 100000) invalid('Configuration text is too long');
    return;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object') invalid('Stored configuration must contain only JSON-like data');
  if (seen.has(value)) invalid('Stored configuration must not contain cycles');
  const array = Array.isArray(value);
  if (array) {
    if (Object.getPrototypeOf(value) !== Array.prototype || value.length > MAX_SOURCES) invalid('Invalid configuration array');
  } else plain(value, 'Configuration object');
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || FORBIDDEN.has(key)) invalid('Forbidden configuration key');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!('value' in descriptor)) invalid('Configuration accessors are forbidden');
    if (array && key === 'length') continue;
    if (!descriptor.enumerable) invalid('Nonenumerable configuration properties are forbidden');
    if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length)) invalid('Invalid configuration array property');
    safeData(descriptor.value, depth + 1, seen, budget);
  }
  if (array && Object.keys(value).length !== value.length) invalid('Sparse configuration arrays are forbidden');
  seen.delete(value);
}
function keys(value, allowed, label) {
  plain(value, label);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) invalid('Unknown ' + label + ' key: ' + key);
}
function configId(value, label) {
  if (!isConfigId(value)) invalid('Invalid ' + label);
  return value;
}
function text(value, label, max = 200) {
  if (typeof value !== 'string' || !value.length || value.length > max || value.trim() !== value || /[\x00-\x1f\x7f]/.test(value)) invalid('Invalid ' + label);
  return value;
}
function id(value, label) {
  text(value, label, 120);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(value)) invalid('Invalid ' + label);
  return value;
}
function integer(value, label, fallback, max = 1000000) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) invalid('Invalid ' + label);
  return value;
}
function configName(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) invalid('Invalid configuration name');
  const name = value.trim();
  if (!name.length || name.length > 120) invalid('Invalid configuration name');
  return name;
}

function normalizeLimits(raw = {}) {
  keys(raw, ['maxActivePerModel', 'metadataTimeoutMs'], 'limits');
  return Object.freeze({
    maxActivePerModel: integer(raw.maxActivePerModel, 'maxActivePerModel', 8),
    metadataTimeoutMs: integer(raw.metadataTimeoutMs, 'metadataTimeoutMs', 5000, 600000),
  });
}

const modelKey = ({provider, model}) => JSON.stringify([provider, model]);
export const targetKey = ({provider, model, effort}) => JSON.stringify([provider, model, effort]);
export const modelTarget = ({provider, model, effort}) => ({provider, model, effort});
const targetFields = ['provider', 'model', 'effort'];

function exactEffort(value) {
  if (value === null) return null;
  if (value === 'default') invalid('Use an exact advertised effort, not default');
  return text(value, 'effort');
}
function targetFieldsOf(item) {
  return { provider: text(item.provider, 'provider'), model: text(item.model, 'model'), effort: exactEffort(item.effort) };
}
function normalizeTarget(item) {
  keys(item, targetFields, 'model target');
  return Object.freeze(targetFieldsOf(item));
}

// Levels are ordinal within a role. Storing an ordered array rather than a
// second numeric key makes gaps and duplicate ordinals unrepresentable.
function normalizeRoles(rows, candidateIds) {
  if (!Array.isArray(rows) || rows.length > 32) invalid('Expected at most 32 roles per preset');
  const ids = new Set(), names = new Set();
  return Object.freeze(rows.map(row => {
    keys(row, ['id', 'name', 'description', 'handoff', 'levels'], 'role');
    const id = configId(row.id, 'role id');
    const name = text(row.name, 'role name', 120);
    if (ids.has(id) || names.has(name.toLowerCase())) invalid('Duplicate role id or name: ' + id);
    ids.add(id); names.add(name.toLowerCase());
    const role = { id, name };
    for (const field of ['description', 'handoff']) {
      if (row[field] !== undefined) role[field] = row[field] === '' ? '' : text(row[field], 'role ' + field, 500);
    }
    if (!Array.isArray(row.levels) || !row.levels.length || row.levels.length > MAX_LEVELS) {
      invalid(`Role ${id} requires 1–${MAX_LEVELS} levels`);
    }
    const labels = new Set();
    role.levels = Object.freeze(row.levels.map((item, index) => {
      keys(item, ['name', 'criteria', ...(candidateIds ? ['candidateId'] : targetFields)], 'role level');
      const location = `${id} L${index + 1}`;
      const name = text(item.name, location + ' name', 80);
      if (labels.has(name.toLowerCase())) invalid('Duplicate level name at ' + location);
      labels.add(name.toLowerCase());
      const criteria = text(item.criteria, location + ' criteria', 500);
      if (!candidateIds) return Object.freeze({ name, criteria, ...targetFieldsOf(item) });
      if (!candidateIds.has(item.candidateId)) invalid(location + ' must reference a candidate in the same preset');
      return Object.freeze({ name, criteria, candidateId: item.candidateId });
    }));
    return Object.freeze(role);
  }));
}

// Only the v6 reader accepts named profiles. A v7 level cannot reference one.
function profiles({ candidates: rows, defaultCandidateId, roles }, enabled) {
  if (!Array.isArray(rows) || rows.length > 128 || (enabled && !rows.length)) invalid('Invalid candidates list');
  const ids = new Set();
  const candidates = rows.map(candidate => {
    keys(candidate, ['id', 'name', 'provider', 'model', 'effort', 'description'], 'candidate');
    const candidateId = id(candidate.id, 'candidate id');
    if (ids.has(candidateId)) invalid('Duplicate candidate id: ' + candidateId);
    ids.add(candidateId);
    const result = { id: candidateId, name: text(candidate.name, 'candidate name', 120),
      ...targetFieldsOf(candidate) };
    if (candidate.description !== undefined) result.description = candidate.description === '' ? '' : text(candidate.description, 'candidate description', 1000);
    return Object.freeze(result);
  });
  if ((enabled || defaultCandidateId !== undefined) && !ids.has(defaultCandidateId)) invalid('defaultCandidateId must explicitly reference a candidate id');
  return { candidates: Object.freeze(candidates), ...(defaultCandidateId === undefined ? {} : { defaultCandidateId }),
    ...(roles === undefined ? {} : { roles: normalizeRoles(roles, ids) }) };
}

function directModels({defaultModel, manualModels, roles}, enabled) {
  if (enabled && defaultModel === undefined) invalid('An enabled preset requires an explicit defaultModel');
  const result = {};
  if (defaultModel !== undefined) result.defaultModel = normalizeTarget(defaultModel);
  if (manualModels !== undefined) {
    if (!Array.isArray(manualModels) || manualModels.length > 128) invalid('Expected at most 128 additional models');
    const seen = new Set();
    result.manualModels = Object.freeze(manualModels.map(item => {
      const target = normalizeTarget(item), key = targetKey(target);
      if (seen.has(key)) invalid('Duplicate manual model and effort');
      seen.add(key);
      return target;
    }));
  }
  if (roles !== undefined) result.roles = normalizeRoles(roles);
  return result;
}

function normalizeCapabilities(rows = [], allowSources = true) {
  if (!Array.isArray(rows) || rows.length > MAX_SOURCES) invalid('Invalid capability list');
  const models = new Set(), archived = new Set();
  return Object.freeze(rows.map(item => {
    keys(item, allowSources ? ['provider','model','description','sources'] : ['provider','model','description'], 'model capability');
    const row = {provider: text(item.provider, 'provider'), model: text(item.model, 'model'),
      description: item.description === '' ? '' : text(item.description, 'capability description', 1000)};
    const key = modelKey(row);
    if (models.has(key)) invalid('Duplicate capability for this provider and model');
    models.add(key);
    if (item.sources !== undefined) {
      if (!Array.isArray(item.sources)) invalid('Expected archived descriptions');
      row.sources = Object.freeze(item.sources.map(source => {
        keys(source, ['presetId','presetName','id','name','effort','description'], 'archived description');
        const record = {presetId: configId(source.presetId, 'source preset id'), presetName: text(source.presetName, 'source preset name', 120),
          id: id(source.id, 'source id'), name: text(source.name, 'source name', 120), effort: exactEffort(source.effort)};
        const identity = JSON.stringify([record.presetId, record.id]);
        if (archived.has(identity) || archived.size >= MAX_SOURCES) invalid('Duplicate or excessive archived descriptions');
        archived.add(identity);
        if (source.description !== undefined) record.description = source.description === '' ? '' : text(source.description, 'archived description', 1000);
        return Object.freeze(record);
      }));
    }
    return Object.freeze(row);
  }));
}

export function initialConfig() {
  return { schemaVersion: 7, activeConfigId: 'config-1', configs: [{ id: 'config-1', name: 'Default preset' }], capabilities: [] };
}

function namedConfigs(raw) {
  plain(raw, 'Configuration sets');
  const version = raw.schemaVersion;
  if (version !== 6 && version !== 7) invalid('Expected schemaVersion 7 or a valid v6 preset collection');
  const direct = version === 7;
  keys(raw, ['schemaVersion', 'enabled', 'limits', 'activeConfigId', 'configs', ...(direct ? ['capabilities'] : [])], 'configuration sets');
  const activeConfigId = configId(raw.activeConfigId, 'activeConfigId');
  if (!Array.isArray(raw.configs) || !raw.configs.length || raw.configs.length > MAX_CONFIGS) invalid('Configuration sets must contain between 1 and 32 configurations');
  const enabled = raw.enabled === undefined ? false : raw.enabled;
  if (typeof enabled !== 'boolean') invalid('Invalid enabled');
  const ids = new Set(), names = new Set();
  const configs = raw.configs.map(entry => {
    keys(entry, ['id', 'name', 'roles', ...(direct ? ['defaultModel','manualModels'] : ['defaultCandidateId','candidates'])], 'configuration preset');
    const id = configId(entry.id, 'configuration id'), name = configName(entry.name);
    if (ids.has(id)) invalid('Duplicate configuration id: ' + id);
    if (names.has(name.toLowerCase())) invalid('Duplicate configuration name: ' + name);
    ids.add(id); names.add(name.toLowerCase());
    const read = direct ? directModels : profiles;
    return Object.freeze({ id, name, ...read(entry, enabled && id === activeConfigId) });
  });
  if (!ids.has(activeConfigId)) invalid('activeConfigId must explicitly reference a configuration id');
  return Object.freeze({ schemaVersion: version, enabled, limits: normalizeLimits(raw.limits), activeConfigId, configs: Object.freeze(configs),
    ...(direct ? { capabilities: normalizeCapabilities(raw.capabilities) } : {}) });
}

export function normalizeConfigSets(raw = initialConfig()) {
  safeData(raw);
  return namedConfigs(raw);
}

// No writes, catalog calls or inferred model defaults. Retain every source,
// including inactive presets, aliases of the same target and unused models.
export function toDirectConfig(raw = initialConfig()) {
  const valid = normalizeConfigSets(raw);
  if (valid.schemaVersion === 7) return raw;
  const library = new Map();
  const configs = valid.configs.map((preset, index) => {
    const result = { id: preset.id, name: raw.configs[index].name };
    const targets = new Map(), unused = new Map();
    for (const {id, name, provider, model, effort, description} of preset.candidates) {
      const target = {provider, model, effort};
      targets.set(id, target);
      unused.set(targetKey(target), target);
      const key = modelKey(target);
      if (!library.has(key)) library.set(key, {provider, model, description: description ?? '', sources: []});
      const row = library.get(key);
      // Never silently make one department's assignment universal. Conflicts
      // remain visible next to an empty shared description for human editing.
      if (row.description !== (description ?? '')) row.description = '';
      row.sources.push({presetId: preset.id, presetName: preset.name, id, name, effort,
        ...(description === undefined ? {} : {description})});
    }
    const bind = id => {
      const target = targets.get(id);
      unused.delete(targetKey(target));
      return {...target};
    };
    if (preset.defaultCandidateId !== undefined) result.defaultModel = bind(preset.defaultCandidateId);
    if (preset.roles !== undefined) result.roles = preset.roles.map(role => ({...role,
      levels: role.levels.map(({name, criteria, candidateId}) => ({name, criteria, ...bind(candidateId)}))}));
    if (unused.size) result.manualModels = [...unused.values()];
    return result;
  });
  const next = {...raw, schemaVersion: 7, configs, capabilities: [...library.values()]};
  normalizeConfigSets(next);
  return next;
}

// End of shared preset schema. The browser embeds this exact implementation.

export function normalizeModelTarget(raw) {
  safeData(raw);
  return normalizeTarget(raw);
}

// A single execution format. Legacy ids are resolved only while reading v6.
export function normalizePolicy(raw = { capabilities: [] }) {
  safeData(raw);
  keys(raw, ['enabled','roles','limits','defaultModel','manualModels','capabilities'], 'policy');
  if (!['defaultModel','manualModels','roles','capabilities'].some(key => Object.hasOwn(raw,key))) invalid('Expected a direct model policy');
  const { enabled = false } = raw;
  if (typeof enabled !== 'boolean') invalid('Invalid enabled');
  return Object.freeze({ enabled, ...directModels(raw, enabled), capabilities: normalizeCapabilities(raw.capabilities, false), limits: normalizeLimits(raw.limits) });
}

export function configuredTargets(preset) {
  const unique = new Map();
  const add = target => { unique.set(targetKey(target), Object.freeze(modelTarget(target))); };
  if (preset.defaultModel) add(preset.defaultModel);
  for (const role of preset.roles ?? []) for (const level of role.levels) add(level);
  for (const target of preset.manualModels ?? []) add(target);
  return [...unique.values()];
}

function activePolicy({ enabled, limits, activeConfigId, configs, capabilities }) {
  const preset = configs.find(entry => entry.id === activeConfigId);
  const used = new Set(configuredTargets(preset).map(modelKey));
  const {id, name, ...routes} = preset;
  const notes = capabilities.filter(item => used.has(modelKey(item)) && item.description)
    .map(({provider,model,description}) => Object.freeze({provider,model,description}));
  return Object.freeze({enabled, ...routes, capabilities: Object.freeze(notes), limits});
}

export function compilePluginConfig(raw = {}) {
  safeData(raw);
  keys(raw, ['ui', 'auditFile'], 'plugin configuration');
  const { ui = initialConfig(), auditFile } = raw;
  if (auditFile !== undefined && typeof auditFile !== 'string') invalid('auditFile must be text');
  const policy = activePolicy(namedConfigs(ui?.schemaVersion === 6 ? toDirectConfig(ui) : ui));
  return Object.freeze({ policy, ...(auditFile?.trim() ? { auditFile } : {}) });
}
