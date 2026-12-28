import { fail } from './errors.js';
import { isConfigId, isLevel } from './config.js';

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
export function selectRoute(config, requestedId, roleId, level) {
  if (!config.enabled) fail('ROUTER_DISABLED', 'Child-agent model routing is disabled');
  const byRole = roleId !== undefined || level !== undefined;
  let candidateId = requestedId === undefined ? config.defaultCandidateId : requestedId;
  if (byRole) {
    if (requestedId !== undefined || !isConfigId(roleId) || !isLevel(level)) fail('INVALID_REQUEST', 'Choose a candidate or a role and level, not both');
    const mapping = config.roles?.find(role => role.id === roleId)?.levels[level - 1];
    if (!mapping) fail('NO_ROUTE', 'No mapping for this role and level in the active preset; no fallback is permitted');
    candidateId = mapping.candidateId;
  }
  const candidate = config.candidates.find(item => item.id === candidateId);
  if (!candidate) fail('NO_ROUTE', 'Selected candidate does not exist; no fallback is permitted');
  const { provider, model, effort } = candidate;
  const reason = byRole ? 'role-level' : requestedId === undefined ? 'default-candidate' : 'explicit-candidate';
  return Object.freeze({ candidateId, provider, model, effort, reason, ...(byRole ? { roleId, level } : {}) });
}

export function validateModel(route, info, tokens) {
  if (!info || typeof info !== 'object' || Array.isArray(info)) fail('NO_ROUTE', 'Selected candidate metadata is unavailable');
  for (const key of ['provider', 'model', 'id']) {
    const value = own(info, key);
    if (value !== undefined && value !== (key === 'provider' ? route.provider : route.model)) fail('NO_ROUTE', 'Selected candidate metadata identity does not match');
  }
  const inputs = own(info, 'inputModalities');
  if (!Array.isArray(inputs)) fail('NO_ROUTE', 'Missing input modalities');
  let text = false;
  for (let i = 0; i < inputs.length; i++) {
    const input = own(inputs, i);
    if (!validText(input)) fail('NO_ROUTE', 'Invalid input modality');
    if (input === 'text') text = true;
  }
  if (!text) fail('NO_ROUTE', 'Selected candidate must support text');
  const context = own(info, 'context');
  const capacity = own(context, 'contextWindow') ?? own(context, 'maxInputTokens') ?? own(info, 'contextWindow');
  if (!Number.isFinite(tokens) || tokens < 0) fail('INVALID_FACTS', 'Context token demand must be nonnegative and finite');
  if (!Number.isFinite(capacity) || capacity < tokens) fail('NO_ROUTE', 'Selected candidate context capacity is unknown or insufficient');
  const reasoning = own(info, 'reasoning');
  const efforts = reasoning === undefined ? [] : own(reasoning, 'efforts');
  if (!Array.isArray(efforts)) fail('NO_ROUTE', 'Selected candidate reasoning capability is unknown');
  const supported = new Set();
  for (let i = 0; i < efforts.length; i++) {
    const item = own(efforts, i), id = typeof item === 'string' ? item : own(item, 'id');
    if (!validText(id) || id === 'default' || supported.has(id)) fail('NO_ROUTE', 'Invalid reasoning effort');
    supported.add(id);
  }
  if (route.effort === null ? supported.size !== 0 : !supported.has(route.effort)) fail('NO_ROUTE', 'Selected candidate effort is not supported; no replacement is permitted');
}
