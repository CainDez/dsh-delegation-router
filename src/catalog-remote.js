import { loadModelCatalog } from './model-catalog.js';
import { hostDiagnostic } from './host-compatibility.js';
import { settingsHealth } from './authorization.js';
import { parsePoolRequest } from './pool-remote.js';
import { parseReviewRequest } from './settings-review.js';

const codec = (name, parse) => ({ mode: 'strict', typeSymbol: 'dsh-delegation-router#' + name, create: () => ({ parse }) });

/** Only reviewSettings can submit an already staged owner Settings form. */
export function catalogDescriptors() {
  return [{
    id: 'dsh-delegation-router#delegationRouter/modelCatalog',
    service: 'delegationRouter', namespace: 'delegationRouter', method: 'modelCatalog',
    invocation: { kind: 'direct' }, parameters: [], cancellation: { parameter: 'signal' },
    result: codec('ModelCatalog', value => {
      if (!value || !Array.isArray(value.groups) || !Array.isArray(value.failures)) throw Error('Invalid catalog result');
      return value;
    }),
  }, {
    id: 'dsh-delegation-router#delegationRouter/poolData',
    service: 'delegationRouter', namespace: 'delegationRouter', method: 'poolData',
    invocation: {kind:'direct'}, cancellation: {parameter:'signal'},
    parameters: [{name:'request', wire:'request', source:'json', codec:codec('PoolDataRequest', parsePoolRequest)}],
    result: codec('PoolDataResult', value => {
      if (!value || !(Array.isArray(value.drafts) || (Array.isArray(value.records) && Array.isArray(value.suggestions)))) throw Error('Invalid pool result');
      return value;
    }),
  }, {
    id: 'dsh-delegation-router#delegationRouter/reviewSettings',
    service: 'delegationRouter', namespace: 'delegationRouter', method: 'reviewSettings',
    invocation: {kind:'direct'}, cancellation: {parameter:'signal'},
    parameters: [{name:'request', wire:'request', source:'json', codec:codec('ReviewSettingsRequest', parseReviewRequest)}],
    result: codec('ReviewSettingsResult', value => {
      if (!['ready','unavailable','saved','cancelled','not-saved','unverified'].includes(value?.state)) throw Error('Invalid review result');
      return value;
    }),
  }];
}

const catalogMethods = ['listProviders', 'listModels', 'resolveModelInfo'];

/** Optional settings RPC face; CLI/headless routing continues without a gateway. */
export async function mountCatalogRemote(service) {
  const registry = service.ctx.get('typert');
  if (!registry) return;
  if (typeof registry.register !== 'function') throw Error('Settings RPC registry is incompatible');
  const llm = service.ctx.llm;
  const catalog = catalogMethods.every(method => typeof llm?.[method] === 'function');
  if (!catalog) {
    // The catalog is optional; a host without these methods keeps routing.
    hostDiagnostic(service.ctx, 'CATALOG_UNAVAILABLE', 'Plugin model catalog disabled: missing host LLM methods.');
    return;
  }
  const { bindTypertRemote, RemoteError } = await import('@deepseek-ai/dsh-typert-protocol');
  if (typeof bindTypertRemote !== 'function' || typeof RemoteError !== 'function') throw Error('Settings RPC protocol is incompatible');
  const remote = bindTypertRemote(service, 'delegationRouter');
  await registry.register({ package: 'dsh-delegation-router', face: 'host', schemas: [], model: { services: [], events: [], objects: [] }, invocations: catalogDescriptors() });
  service.typertRemote = remote;
  service.catalogRemoteError = RemoteError;
  const requests = service.catalogRequests = new Set();
  service.ctx.effect(() => () => { for (const controller of requests) controller.abort(); requests.clear(); }, 'delegationRouter.catalog');
}

export async function invokeCatalogRemote(service, signal) {
  // This browser settings endpoint does not add an entitlement for workspace-
  // scoped remote principals. The session tool uses the catalog directly.
  const RemoteError = service.catalogRemoteError;
  if (!RemoteError || service.ctx.invocation?.peer?.principal?.kind !== 'owner') {
    if (RemoteError) throw new RemoteError('gateway/forbidden', 'Model catalog requires the authenticated owner settings connection.', {});
    throw Error('Model catalog RPC is unavailable.');
  }
  if (!service.catalogRequests) {
    throw new RemoteError('delegation-router/catalog', 'Model catalog RPC is unavailable.', { code: 'CATALOG_UNAVAILABLE' });
  }
  try {
    const controller = new AbortController();
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    service.catalogRequests.add(controller);
    try {
      const catalog = await loadModelCatalog(service.ctx.llm, combined);
      combined.throwIfAborted();
      return { ...catalog, health: settingsHealth(service) };
    }
    finally { service.catalogRequests.delete(controller); }
  }
  catch {
    // Never send adapter exception text (it may contain URLs or credential details).
    throw new RemoteError('delegation-router/catalog', 'Model catalog request failed. No retry, model substitution or settings write was attempted.', { code: 'CATALOG_FAILED' });
  }
}
