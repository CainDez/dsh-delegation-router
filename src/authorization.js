import { fail } from './errors.js';

function routeField(route, key) {
  const value = route && Object.getOwnPropertyDescriptor(route, key)?.value;
  return typeof value === 'string' && value && value.length <= 200 && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value) ? value : null;
}

function effortField(source, key) {
  const field = Object.getOwnPropertyDescriptor(source, key);
  if (field?.value === null) return null;
  const effort = routeField(source, key);
  if (!effort || effort === 'default') fail('AUTHORIZATION_INVALID', 'Invalid model-selection effort constraint');
  return effort;
}

function validatedRoutes(routes) {
  if (!Array.isArray(routes) || !routes.length) fail('AUTHORIZATION_INVALID', 'Native model-selection policy must contain exact routes');
  const seen = new Set();
  return Array.from(routes, route => {
    const provider = routeField(route, 'provider'), model = routeField(route, 'model');
    if (!provider || !model || Array.isArray(route)) {
      fail('AUTHORIZATION_INVALID', 'Native model-selection policy contains an invalid route');
    }
    const key = provider + '\0' + model;
    if (seen.has(key)) fail('AUTHORIZATION_INVALID', 'Native model-selection policy repeats a route');
    seen.add(key);
    const result = { provider, model };
    // Stock DSH grants model pairs. Never widen an explicitly narrower grant
    // to all efforts while projecting away unrelated private adapter fields.
    if (Object.hasOwn(route, 'effort')) result.effort = effortField(route, 'effort');
    if (Object.hasOwn(route, 'efforts')) {
      const items = Object.getOwnPropertyDescriptor(route, 'efforts').value;
      if (!Array.isArray(items) || items.length > 4096) fail('AUTHORIZATION_INVALID', 'Invalid model-selection effort list');
      result.efforts = Array.from({length:items.length}, (_, index) => effortField(items, index));
    }
    return result;
  });
}

/** A model selected since the last request is already authoritative. */
export function parentRouteSnapshot(parent) {
  const current = parent.model?.current?.();
  return { provider: routeField(current, 'provider'), model: routeField(current, 'model'), effort: routeField(current, 'reasoningEffort') };
}

function explicitRoutes(selection) {
  if (selection !== undefined && typeof selection?.allowedRoutes !== 'function') fail('AUTHORIZATION_UNAVAILABLE', 'Host model selection is unreadable');
  const routes = selection?.allowedRoutes();
  return routes === undefined ? undefined : validatedRoutes(routes);
}

// The native default is informational and never grants explicit selection.
// Only the owner settings RPC may return the full Host allowlist.
export function settingsHealth(service) {
  const state = service.manager.status();
  const result = { service: 'mounted', configuration: state.configurationError ? 'invalid' : 'valid', enabled: state.enabled,
    authorization: 'unavailable', allowedRoutes: [], nativeDefault: null };
  let selection;
  try {
    selection = service.ctx.get('subagentModelSelection');
    const routes = explicitRoutes(selection);
    result.authorization = routes ? 'allowlist' : 'parent-only';
    result.allowedRoutes = routes ?? [];
  } catch { /* Malformed settings are not the same as parent-only selection. */ }
  try {
    const route = selection?.defaultRoute?.();
    if (route !== undefined) result.nativeDefault = validatedRoutes([route])[0];
  } catch { /* Never forward host error details or substitute another default. */ }
  return result;
}

export function createAuthorizationReader(ctx) {
  return parent => {
    const routes = explicitRoutes(ctx.get('subagentModelSelection'));
    if (routes !== undefined) return routes;
    const { provider, model } = parentRouteSnapshot(parent);
    if (!provider || !model) {
      fail('AUTHORIZATION_UNAVAILABLE', 'Parent delegation route is unresolved');
    }
    return [{ provider, model }];
  };
}
