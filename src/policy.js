import { createHash } from 'node:crypto';
import { fail } from './errors.js';
import { configuredTargets, isConfigId, isLevel, modelTarget, normalizeModelTarget, targetKey } from './config.js';

// Model and authorization metadata must never invoke an adapter getter.
function own(value, key) {
  if (!value || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (descriptor && !('value' in descriptor)) fail('NO_ROUTE', 'Invalid model metadata');
  return descriptor?.value;
}
const validText = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);

export function authorized(candidate, routes) {
  if (!Array.isArray(routes)) return false;
  return routes.some(route => {
    if (!route || typeof route !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(route))) return false;
    for (const key of Reflect.ownKeys(route)) {
      const descriptor = Object.getOwnPropertyDescriptor(route, key);
      if (!['provider', 'model', 'effort', 'efforts'].includes(key) || !descriptor.enumerable || !('value' in descriptor)) return false;
    }
    if (own(route, 'provider') !== candidate.provider || own(route, 'model') !== candidate.model) return false;
    const effort = own(route, 'effort'), efforts = own(route, 'efforts');
    return (effort === undefined || effort === candidate.effort) &&
      (efforts === undefined || Array.isArray(efforts) && efforts.includes(candidate.effort));
  });
}

/** Select once from the frozen policy. Only the resulting model needs metadata. */
export function selectRoute(config, target, roleId, level) {
  if (!config.enabled) fail('ROUTER_DISABLED', 'Child-agent model routing is disabled');
  const byRole = roleId !== undefined || level !== undefined;
  if (config.pool && (byRole || target === undefined)) {
    fail('INVALID_REQUEST', 'Pool selection requires an exact target; no roles, levels or default');
  }
  if (byRole && target !== undefined) {
    fail('INVALID_REQUEST', 'Choose one model target or a role and level, not both');
  }
  let mapping;
  if (byRole) {
    if (!isConfigId(roleId) || !isLevel(level)) fail('INVALID_REQUEST', 'Invalid role or level');
    mapping = config.roles?.find(role => role.id === roleId)?.levels[level - 1];
    if (!mapping) fail('NO_ROUTE', 'No mapping for this role and level in the active preset; no fallback is permitted');
  }
  if (target !== undefined) {
    let key;
    try { key = targetKey(normalizeModelTarget(target)); }
    catch { fail('INVALID_REQUEST', 'Expected an exact model target with an explicit effort or null'); }
    mapping = configuredTargets(config).find(item => targetKey(item) === key);
    if (!mapping) fail('NO_ROUTE', 'This exact model and effort are not configured in the active preset');
  }
  const selected = modelTarget(mapping ?? config.defaultModel);
  // Preserve journal compatibility without making the audit id a selector.
  const candidateId = 'route:' + createHash('sha256').update(targetKey(selected)).digest('hex');
  const reason = byRole ? 'role-level' : target !== undefined ? 'explicit-model' : 'default-model';
  return Object.freeze({candidateId, ...selected, reason, ...(byRole ? {roleId, level} : {})});
}

export function validateModel(route, info, tokens) {
  if (!info || typeof info !== 'object' || Array.isArray(info)) fail('NO_ROUTE', 'Selected model metadata is unavailable');
  for (const key of ['provider', 'model', 'id']) {
    const value = own(info, key);
    if (value !== undefined && value !== (key === 'provider' ? route.provider : route.model)) fail('NO_ROUTE', 'Selected model metadata identity does not match');
  }
  const inputs = own(info, 'inputModalities');
  if (!Array.isArray(inputs)) fail('NO_ROUTE', 'Missing input modalities');
  let text = false;
  for (let i = 0; i < inputs.length; i++) {
    const input = own(inputs, i);
    if (!validText(input)) fail('NO_ROUTE', 'Invalid input modality');
    if (input === 'text') text = true;
  }
  if (!text) fail('NO_ROUTE', 'Selected model must support text');
  const context = own(info, 'context');
  const capacity = own(context, 'contextWindow') ?? own(context, 'maxInputTokens') ?? own(info, 'contextWindow');
  if (!Number.isFinite(tokens) || tokens < 0) fail('INVALID_FACTS', 'Context token demand must be nonnegative and finite');
  if (!Number.isFinite(capacity) || capacity < tokens) fail('NO_ROUTE', 'Selected model context capacity is unknown or insufficient');
  const reasoning = own(info, 'reasoning');
  const efforts = reasoning === undefined ? [] : own(reasoning, 'efforts');
  if (!Array.isArray(efforts)) fail('NO_ROUTE', 'Selected model reasoning capability is unknown');
  const supported = new Set();
  for (let i = 0; i < efforts.length; i++) {
    const item = own(efforts, i), id = typeof item === 'string' ? item : own(item, 'id');
    if (!validText(id) || id === 'default' || supported.has(id)) fail('NO_ROUTE', 'Invalid reasoning effort');
    supported.add(id);
  }
  if (route.effort === null ? supported.size !== 0 : !supported.has(route.effort)) fail('NO_ROUTE', 'Selected model effort is not supported; no replacement is permitted');
}
