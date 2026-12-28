const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_CONFIGS = 32;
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
  if (++budget.nodes > 50000 || depth > 32) invalid('Stored configuration exceeds structural limits');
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
    if (Object.getPrototypeOf(value) !== Array.prototype || value.length > 1024) invalid('Invalid configuration array');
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
      keys(item, ['name', 'criteria', 'candidateId'], 'role level');
      const location = `${id} L${index + 1}`;
      const name = text(item.name, location + ' name', 80);
      if (labels.has(name.toLowerCase())) invalid('Duplicate level name at ' + location);
      labels.add(name.toLowerCase());
      const criteria = text(item.criteria, location + ' criteria', 500);
      if (!candidateIds.has(item.candidateId)) invalid(location + ' must reference a candidate in the same preset');
      return Object.freeze({ name, criteria, candidateId: item.candidateId });
    }));
    return Object.freeze(role);
  }));
}

function profiles({ candidates: rows, defaultCandidateId, roles }, enabled) {
  if (!Array.isArray(rows) || rows.length > 128 || (enabled && !rows.length)) invalid('Invalid candidates list');
  const ids = new Set();
  const candidates = rows.map(candidate => {
    keys(candidate, ['id', 'name', 'provider', 'model', 'effort', 'description'], 'candidate');
    const candidateId = id(candidate.id, 'candidate id');
    if (ids.has(candidateId)) invalid('Duplicate candidate id: ' + candidateId);
    ids.add(candidateId);
    const effort = candidate.effort === null ? null : text(candidate.effort, 'candidate effort');
    if (effort === 'default') invalid('Candidate effort must be an exact advertised value, not default');
    const result = { id: candidateId, name: text(candidate.name, 'candidate name', 120),
      provider: text(candidate.provider, 'provider'), model: text(candidate.model, 'model'), effort };
    if (candidate.description !== undefined) result.description = candidate.description === '' ? '' : text(candidate.description, 'candidate description', 1000);
    return Object.freeze(result);
  });
  if ((enabled || defaultCandidateId !== undefined) && !ids.has(defaultCandidateId)) invalid('defaultCandidateId must explicitly reference a candidate id');
  return { candidates: Object.freeze(candidates), ...(defaultCandidateId === undefined ? {} : { defaultCandidateId }),
    ...(roles === undefined ? {} : { roles: normalizeRoles(roles, ids) }) };
}

// Runtime policy is a projection, never a second storage schema.
export function normalizePolicy(raw = { candidates: [] }) {
  safeData(raw);
  keys(raw, ['enabled', 'candidates', 'defaultCandidateId', 'roles', 'limits'], 'policy');
  const { enabled = false } = raw;
  if (typeof enabled !== 'boolean') invalid('Invalid enabled');
  return Object.freeze({ enabled, ...profiles(raw, enabled), limits: normalizeLimits(raw.limits) });
}

export function initialConfig() {
  return { schemaVersion: 6, activeConfigId: 'config-1', configs: [{ id: 'config-1', name: 'Default preset', candidates: [] }] };
}

function namedConfigs(raw) {
  keys(raw, ['schemaVersion', 'enabled', 'limits', 'activeConfigId', 'configs'], 'configuration sets');
  if (raw.schemaVersion !== 6) invalid('Expected schemaVersion 6 with independent presets');
  const activeConfigId = configId(raw.activeConfigId, 'activeConfigId');
  if (!Array.isArray(raw.configs) || !raw.configs.length || raw.configs.length > MAX_CONFIGS) invalid('Configuration sets must contain between 1 and 32 configurations');
  const enabled = raw.enabled === undefined ? false : raw.enabled;
  if (typeof enabled !== 'boolean') invalid('Invalid enabled');
  const ids = new Set(), names = new Set();
  const configs = raw.configs.map(entry => {
    keys(entry, ['id', 'name', 'defaultCandidateId', 'candidates', 'roles'], 'configuration preset');
    const id = configId(entry.id, 'configuration id'), name = configName(entry.name);
    if (ids.has(id)) invalid('Duplicate configuration id: ' + id);
    if (names.has(name.toLowerCase())) invalid('Duplicate configuration name: ' + name);
    ids.add(id); names.add(name.toLowerCase());
    return Object.freeze({ id, name, ...profiles(entry, enabled && id === activeConfigId) });
  });
  if (!ids.has(activeConfigId)) invalid('activeConfigId must explicitly reference a configuration id');
  return Object.freeze({ schemaVersion: 6, enabled, limits: normalizeLimits(raw.limits), activeConfigId, configs: Object.freeze(configs) });
}

export function normalizeConfigSets(raw = initialConfig()) {
  safeData(raw);
  return namedConfigs(raw);
}

function activePolicy({ enabled, limits, activeConfigId, configs }) {
  const { candidates, defaultCandidateId, roles } = configs.find(entry => entry.id === activeConfigId);
  return Object.freeze({ enabled, candidates, ...(defaultCandidateId === undefined ? {} : { defaultCandidateId }),
    ...(roles === undefined ? {} : { roles }), limits });
}

export function compilePluginConfig(raw = {}) {
  safeData(raw);
  keys(raw, ['ui', 'auditFile'], 'plugin configuration');
  const { ui = initialConfig(), auditFile } = raw;
  if (auditFile !== undefined && typeof auditFile !== 'string') invalid('auditFile must be text');
  const policy = activePolicy(namedConfigs(ui));
  return Object.freeze({ policy, ...(auditFile?.trim() ? { auditFile } : {}) });
}
