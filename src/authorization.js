import { parentAgentOptionsForDelegation } from '@deepseek-ai/dsh-subagent';
import { fail } from './errors.js';

function validatedRoutes(routes) {
  if (!Array.isArray(routes) || !routes.length) fail('AUTHORIZATION_INVALID', 'Native model-selection policy must contain exact routes');
  const seen = new Set();
  return routes.map(route => {
    if (!route || typeof route !== 'object' || Array.isArray(route) || typeof route.provider !== 'string' || !route.provider || typeof route.model !== 'string' || !route.model) {
      fail('AUTHORIZATION_INVALID', 'Native model-selection policy contains an invalid route');
    }
    const key = route.provider + '\0' + route.model;
    if (seen.has(key)) fail('AUTHORIZATION_INVALID', 'Native model-selection policy repeats a route');
    seen.add(key);
    return { provider: route.provider, model: route.model };
  });
}

/** Read only the effective request route, never credentials or other Agent options. */
export function parentRouteSnapshot(parent) {
  const options=parentAgentOptionsForDelegation(parent);
  return { provider:options.provider ?? null,model:options.model ?? null,effort:options.reasoningEffort ?? null };
}
// RC1 keeps old policy events for replay only. Match tool-subagent's live
// setting, including its distinction between disabled and malformed settings.
export function createAuthorizationReader(ctx) {
  return parent => {
    const selection = ctx.get('subagentModelSelection');
    if (selection !== undefined && typeof selection?.allowedRoutes !== 'function') fail('AUTHORIZATION_UNAVAILABLE', 'Host model selection is unreadable');
    const routes = selection?.allowedRoutes();
    if (routes !== undefined) return validatedRoutes(routes);
    // Uses captured request config, not stale Agent creation defaults.
    const options = parentAgentOptionsForDelegation(parent);
    if (typeof options.provider !== 'string' || !options.provider || typeof options.model !== 'string' || !options.model) {
      fail('AUTHORIZATION_UNAVAILABLE', 'Parent delegation route is unresolved');
    }
    return [{ provider: options.provider, model: options.model }];
  };
}
