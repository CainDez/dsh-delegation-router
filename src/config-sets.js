import { normalizeConfig } from './config.js';

const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_CONFIGS = 32;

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
    if (array && !/^(0|[1-9][0-9]*)$/.test(key)) invalid('Invalid configuration array property');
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
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value)) invalid('Invalid ' + label);
  return value;
}
function text(value, label, max) {
  if (typeof value !== 'string' || !value.length || value.length > max || value.trim() !== value || /[\x00-\x1f\x7f]/.test(value)) invalid('Invalid ' + label);
  return value;
}
function configName(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) invalid('Invalid configuration name');
  const name = value.trim();
  if (!name.length || name.length > 120) invalid('Invalid configuration name');
  return name;
}

/** Validate both storage versions without rewriting the original settings. */
export function normalizeConfigSets(raw) {
  safeData(raw);
  return normalizeNamedConfigs(raw);
}

function normalizeNamedConfigs(raw) {
  keys(raw, ['schemaVersion', 'enabled', 'candidates', 'limits', 'activeConfigId', 'configs'], 'configuration sets');
  const { schemaVersion } = raw;
  if (schemaVersion !== 4 && schemaVersion !== 5) invalid('Unsupported schemaVersion; configuration sets require schemaVersion 4 or 5');
  const independent = schemaVersion === 5;
  const activeConfigId = configId(raw.activeConfigId, 'activeConfigId');
  if (!Array.isArray(raw.configs) || !raw.configs.length || raw.configs.length > MAX_CONFIGS) invalid('Configuration sets must contain between 1 and 32 configurations');
  const enabled = raw.enabled === undefined ? false : raw.enabled;
  if (typeof enabled !== 'boolean') invalid('Invalid enabled');
  // v4 still needs its shared route definitions. The former v5 draft pool
  // is accepted as legacy storage but plays no role in configuring routes.
  const shared = normalizeConfig({ schemaVersion: 3, enabled: false, candidates: independent ? undefined : raw.candidates, limits: raw.limits });
  if (!independent && enabled && !shared.candidates.length) invalid('Invalid candidates list');
  const candidateIds = new Set(shared.candidates.map(candidate => candidate.id));
  const ids = new Set(), names = new Set();
  const configs = raw.configs.map(entry => {
    keys(entry, ['id', 'name', 'defaultCandidateId', independent ? 'candidates' : 'overrides'], 'configuration preset');
    const id = configId(entry.id, 'configuration id'), name = configName(entry.name);
    if (ids.has(id)) invalid('Duplicate configuration id: ' + id);
    if (names.has(name.toLowerCase())) invalid('Duplicate configuration name: ' + name);
    ids.add(id); names.add(name.toLowerCase());
    const { defaultCandidateId } = entry;
    if (independent) {
      if (!Array.isArray(entry.candidates)) invalid('Preset candidates must be a list');
      // Structurally validate every preset. Only the active one is subject to
      // the enabled-policy requirements (non-empty list and a local default).
      const { candidates } = normalizeConfig({ schemaVersion: 3, enabled: enabled && id === activeConfigId,
        candidates: entry.candidates, defaultCandidateId });
      return Object.freeze({ id, name, ...(defaultCandidateId === undefined ? {} : { defaultCandidateId }), candidates });
    }
    if ((enabled || defaultCandidateId !== undefined) && !candidateIds.has(defaultCandidateId)) invalid('Preset defaultCandidateId must explicitly reference a global candidate id');
    const overridesRaw = entry.overrides === undefined ? [] : entry.overrides;
    if (!Array.isArray(overridesRaw) || overridesRaw.length > shared.candidates.length) invalid('Invalid preset overrides list');
    const overrideIds = new Set();
    const overrides = overridesRaw.map(override => {
      keys(override, ['id', 'name', 'description'], 'candidate override');
      if (!candidateIds.has(override.id) || overrideIds.has(override.id)) invalid('Candidate overrides must uniquely reference global candidate ids');
      overrideIds.add(override.id);
      const result = { id: override.id, name: text(override.name, 'candidate override name', 120) };
      if (override.description !== undefined) result.description = override.description === '' ? '' : text(override.description, 'candidate override description', 1000);
      return Object.freeze(result);
    });
    const result = { id, name, overrides: Object.freeze(overrides) };
    if (defaultCandidateId !== undefined) result.defaultCandidateId = defaultCandidateId;
    return Object.freeze(result);
  });
  if (!ids.has(activeConfigId)) invalid('activeConfigId must explicitly reference a configuration id');
  return Object.freeze({ schemaVersion, enabled, candidates: shared.candidates, limits: shared.limits, activeConfigId, configs: Object.freeze(configs) });
}

/** Project only the active preset into the runtime policy; v4 overlays its shared routes. */
export function compileStoredConfig(raw) {
  safeData(raw);
  if (raw?.schemaVersion !== 4 && raw?.schemaVersion !== 5) return normalizeConfig(raw);
  const normalized = normalizeNamedConfigs(raw);
  const active = normalized.configs.find(entry => entry.id === normalized.activeConfigId);
  return normalizeConfig({ schemaVersion: 3, enabled: normalized.enabled, limits: normalized.limits,
    candidates: presetCandidates(normalized, active), defaultCandidateId: active.defaultCandidateId });
}

function presetCandidates(normalized, preset) {
  if (normalized.schemaVersion === 5) return preset.candidates;
  const overrides = new Map(preset.overrides.map(override => [override.id, override]));
  return normalized.candidates.map(candidate => ({ ...candidate, ...overrides.get(candidate.id) }));
}

/** Read the editable named presets without writing or initializing a pool. */
export function editableConfigSets(raw) {
  safeData(raw);
  if (raw?.schemaVersion === 4 || raw?.schemaVersion === 5) {
    const { activeConfigId, enabled, configs, schemaVersion, candidates } = normalizeNamedConfigs(raw);
    return { schemaVersion: 5, ...(raw.enabled === undefined ? {} : { enabled }),
      ...(raw.limits === undefined ? {} : { limits: raw.limits }), activeConfigId,
      configs: schemaVersion === 5 ? raw.configs : configs.map(({ id, name, defaultCandidateId, overrides }) => ({
        id, name, candidates: presetCandidates({ schemaVersion, candidates }, { overrides }),
        ...(defaultCandidateId === undefined ? {} : { defaultCandidateId }),
      })) };
  }
  const { enabled, candidates, defaultCandidateId } = normalizeConfig(raw);
  return { schemaVersion: 5, ...(raw?.enabled === undefined ? {} : { enabled }),
    ...(raw?.limits === undefined ? {} : { limits: raw.limits }), activeConfigId: 'config-1',
    configs: [{ id: 'config-1', name: 'Default preset', candidates,
      ...(defaultCandidateId === undefined ? {} : { defaultCandidateId }) }] };
}
