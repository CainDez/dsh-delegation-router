const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_CONFIGS = 32;
const MAX_ITEMS = 4096;
export const isConfigId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value);

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'INVALID_CONFIG' });
}
function plain(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid(label + ' must be a plain object');
}
// Inspect every descriptor, including inactive pools, before reading any value.
function safeData(value, depth = 0, seen = new Set(), budget = { nodes: 0 }) {
  // Bound total work across all pools, including disabled targets and capabilities.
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
    if (Object.getPrototypeOf(value) !== Array.prototype || value.length > MAX_ITEMS) invalid('Invalid configuration array');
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
const targetFields = ['provider', 'model', 'effort'];
export const POOL_PREFERENCES = Object.freeze(['balanced', 'quality', 'economy', 'custom']);
export const DELEGATION_TENDENCIES = Object.freeze(['autonomous', 'conservative', 'balanced', 'proactive', 'independent_review']);
// Existing v8 documents predate delegation advice. Never opt them in on an unrelated edit.
export function tendencyOf(value) {
  if (!Object.hasOwn(value, 'delegationTendency')) return 'autonomous';
  if (!DELEGATION_TENDENCIES.includes(value.delegationTendency)) invalid('Invalid delegation tendency');
  return value.delegationTendency;
}
export const POOL_BILLING = Object.freeze(['api', 'subscription', 'free', 'local', 'unknown']);
export const POOL_COST = Object.freeze(['low', 'medium', 'high', 'unknown']);

function exactEffort(value) {
  if (value === null) return null;
  if (value === 'default') invalid('Use an exact advertised effort, not default');
  return text(value, 'effort');
}
function targetFieldsOf(item) {
  return { provider: text(item.provider, 'provider'), model: text(item.model, 'model'), effort: exactEffort(item.effort) };
}

function normalizePricing(raw) {
  keys(raw, ['currency', 'input', 'output', 'cacheRead', 'cacheWrite'], 'pricing');
  if (typeof raw.currency !== 'string' || !/^[A-Z]{3}$/.test(raw.currency)) invalid('Invalid pricing currency');
  const result = { currency: raw.currency };
  for (const field of ['input', 'output', 'cacheRead', 'cacheWrite']) {
    if (field.startsWith('cache') && raw[field] === undefined) continue;
    if (!Number.isFinite(raw[field]) || raw[field] < 0) invalid('Invalid per-million price: ' + field);
    result[field] = raw[field];
  }
  return Object.freeze(result);
}

function normalizePool(raw, enabled) {
  keys(raw, ['targets', 'preference', 'instruction', 'experience', 'retentionDays'], 'pool');
  if (!POOL_PREFERENCES.includes(raw.preference)) invalid('Invalid pool preference');
  if (!Array.isArray(raw.targets)) invalid('Expected a list of pool targets');
  const seen = new Set();
  const targets = raw.targets.map(item => {
    keys(item, [...targetFields, 'enabled', 'billing', 'cost', 'note', 'pricing'], 'pool target');
    const target = { ...targetFieldsOf(item), enabled: item.enabled === undefined ? true : item.enabled };
    if (typeof target.enabled !== 'boolean') invalid('Invalid pool target enabled');
    const key = targetKey(target);
    if (seen.has(key)) invalid('Duplicate pool model and effort');
    seen.add(key);
    for (const [field, choices] of [['billing', POOL_BILLING], ['cost', POOL_COST]]) {
      if (item[field] === undefined) continue;
      if (!choices.includes(item[field])) invalid('Invalid pool target ' + field);
      target[field] = item[field];
    }
    if (item.note !== undefined) target.note = item.note === '' ? '' : text(item.note, 'pool target note', 500);
    if (item.pricing !== undefined) target.pricing = normalizePricing(item.pricing);
    return Object.freeze(target);
  });
  if (enabled && !targets.some(item => item.enabled)) invalid('An enabled active pool requires at least one enabled target');
  const { experience = false } = raw;
  if (typeof experience !== 'boolean') invalid('Invalid pool experience');
  const pool = { targets: Object.freeze(targets), preference: raw.preference, experience,
    retentionDays: integer(raw.retentionDays, 'pool retentionDays', 90, 365) };
  if (raw.instruction !== undefined) pool.instruction = raw.instruction === '' ? '' : text(raw.instruction, 'pool instruction', 500);
  return Object.freeze(pool);
}

function normalizeCapabilities(rows = []) {
  if (!Array.isArray(rows) || rows.length > MAX_ITEMS) invalid('Invalid capability list');
  const models = new Set();
  const fields = ['provider', 'model', 'description', 'generated', 'basis'];
  return Object.freeze(rows.map(item => {
    keys(item, fields, 'model capability');
    const row = {provider: text(item.provider, 'provider'), model: text(item.model, 'model'),
      description: item.description === '' ? '' : text(item.description, 'capability description', 1000)};
    for (const field of ['generated', 'basis']) {
      if (item[field] !== undefined) row[field] = item[field] === '' ? '' : text(item[field], 'capability ' + field, field === 'basis' ? 500 : 1000);
    }
    const key = modelKey(row);
    if (models.has(key)) invalid('Duplicate capability for this provider and model');
    models.add(key);
    return Object.freeze(row);
  }));
}

export function initialConfig() {
  return { schemaVersion: 8, delegationTendency: 'balanced', activeConfigId: 'pool-1', configs: [
    { id: 'pool-1', name: 'Default pool', pool: { targets: [], preference: 'balanced' } },
  ], capabilities: [] };
}

function namedConfigs(raw) {
  plain(raw, 'Model pools');
  if (raw.schemaVersion !== 8) invalid('Unsupported model pool format. Expected schemaVersion 8 with only model pools; back up old settings and configure new pools.');
  keys(raw, ['schemaVersion', 'enabled', 'delegationTendency', 'limits', 'activeConfigId', 'configs', 'capabilities'], 'model pools');
  const activeConfigId = configId(raw.activeConfigId, 'activeConfigId');
  if (!Array.isArray(raw.configs) || !raw.configs.length || raw.configs.length > MAX_CONFIGS) invalid('Configuration sets must contain between 1 and 32 configurations');
  const enabled = raw.enabled === undefined ? false : raw.enabled;
  if (typeof enabled !== 'boolean') invalid('Invalid enabled');
  const ids = new Set(), names = new Set();
  const configs = raw.configs.map(entry => {
    keys(entry, ['id', 'name', 'pool'], 'model pool');
    if (!Object.hasOwn(entry, 'pool')) invalid('Each entry must contain a model pool');
    const id = configId(entry.id, 'configuration id'), name = configName(entry.name);
    if (ids.has(id)) invalid('Duplicate configuration id: ' + id);
    if (names.has(name.toLowerCase())) invalid('Duplicate configuration name: ' + name);
    ids.add(id); names.add(name.toLowerCase());
    const active = enabled && id === activeConfigId;
    return Object.freeze({ id, name, pool: normalizePool(entry.pool, active) });
  });
  if (!ids.has(activeConfigId)) invalid('activeConfigId must explicitly reference a configuration id');
  return Object.freeze({ schemaVersion: 8, enabled, delegationTendency: tendencyOf(raw), limits: normalizeLimits(raw.limits), activeConfigId,
    configs: Object.freeze(configs), capabilities: normalizeCapabilities(raw.capabilities) });
}

export function normalizeConfigSets(raw = initialConfig()) {
  safeData(raw);
  return namedConfigs(raw);
}

// Pool copies are detached. Disabled targets stay disabled regardless of merge order.
export function poolDraft(sets, ids) {
  safeData(ids);
  if (!Array.isArray(ids)) invalid('Expected source pool IDs');
  const valid = normalizeConfigSets(sets);
  const pools = new Map(valid.configs.map(({ id, pool }) => [id, pool]));
  const selected = [...new Set(ids)].map(id => {
    if (!pools.has(id)) invalid('Unknown source pool ID');
    return pools.get(id);
  });
  const targets = new Map();
  for (const pool of selected) {
    for (const item of pool.targets) {
      const key = targetKey(item), prev = targets.get(key);
      const row = { ...item, ...prev, enabled: item.enabled && prev?.enabled !== false };
      if (row.pricing) row.pricing = { ...row.pricing };
      targets.set(key, row);
    }
  }
  if (targets.size > MAX_ITEMS) invalid('Too many merged targets; select fewer pools');
  const source = selected.length === 1 ? selected[0] : undefined;
  return { preference: 'balanced', experience: false, retentionDays: 90, ...source, targets: [...targets.values()] };
}

// End of shared pool schema. The browser embeds this exact implementation.

// Host-only descriptor check for partial tool requests, before spreading fields
// into a complete configuration and validating the result against its schema.
export function assertConfigData(value) {
  safeData(value);
}

export const modelTarget = ({provider, model, effort}) => ({provider, model, effort});

export function normalizeModelTarget(raw) {
  safeData(raw);
  keys(raw, targetFields, 'model target');
  return Object.freeze(targetFieldsOf(raw));
}

export function normalizePolicy(raw = { delegationTendency: 'balanced', pool: { targets: [], preference: 'balanced' } }) {
  safeData(raw);
  keys(raw, ['enabled', 'delegationTendency', 'limits', 'capabilities', 'pool'], 'policy');
  const { enabled = false } = raw;
  if (typeof enabled !== 'boolean') invalid('Invalid enabled');
  return runtimePolicy(enabled, normalizePool(raw.pool, enabled), normalizeCapabilities(raw.capabilities), normalizeLimits(raw.limits), tendencyOf(raw));
}

export function configuredTargets({ pool }) {
  return pool.targets.filter(item => item.enabled !== false).map(item => Object.freeze(modelTarget(item)));
}

function runtimePolicy(enabled, pool, capabilities, limits, delegationTendency) {
  const used = new Set(pool.targets.filter(item => item.enabled).map(modelKey));
  const notes = capabilities.filter(item => used.has(modelKey(item)) && (item.description || item.generated));
  // Preserve the exact policy digest for unmodified v8 documents and equivalent explicit autonomy.
  return Object.freeze({ enabled, pool, capabilities: Object.freeze(notes), limits,
    ...(delegationTendency === 'autonomous' ? {} : { delegationTendency }) });
}

export function compilePluginConfig(raw = {}) {
  safeData(raw);
  keys(raw, ['ui', 'auditFile'], 'plugin configuration');
  const { ui = initialConfig(), auditFile } = raw;
  if (auditFile !== undefined && typeof auditFile !== 'string') invalid('auditFile must be text');
  const { enabled, limits, activeConfigId, configs, capabilities, delegationTendency } = namedConfigs(ui);
  const { pool } = configs.find(entry => entry.id === activeConfigId);
  const policy = runtimePolicy(enabled, pool, capabilities, limits, delegationTendency);
  return Object.freeze({ policy, ...(auditFile?.trim() ? { auditFile } : {}) });
}
