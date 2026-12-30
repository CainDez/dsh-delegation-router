import { isDeepStrictEqual } from 'node:util';
import { assertConfigData, isConfigId, modelTarget, normalizeConfigSets, normalizeModelTarget, targetKey } from './config.js';
import { settingsHealth } from './authorization.js';
import { authorized } from './policy.js';
import { buildAbilityDrafts } from './ability-draft.js';
import { isEvidence } from './usage.js';
import { loadModelCatalog } from './model-catalog.js';
import { fail } from './errors.js';

const invalid = () => fail('INVALID_POOL_REQUEST', 'Invalid pool settings request');
const stale = () => fail('POOL_STALE', 'Reload the active saved model pool');
const layerMismatch = () => fail('POOL_LAYER_MISMATCH', 'The model pool configuration layers do not agree');
const settingsUnavailable = () => fail('POOL_SETTINGS_UNAVAILABLE', 'The router settings entry is unavailable');
const fields = { summary:[], clear:[], remove:['id'], disable:['id'], correct:['id','outcome'], draft:['targets','generator','language'] };
const publicErrors = new Set(['INVALID_POOL_REQUEST','POOL_STALE','POOL_LAYER_MISMATCH','POOL_SETTINGS_UNAVAILABLE','POOL_UNAVAILABLE','INVALID_DRAFT_REQUEST',
  'DRAFT_METADATA','DRAFT_PREPARE','DRAFT_AUTHORIZATION','DRAFT_GENERATION','DRAFT_OUTPUT','DRAFT_TIMEOUT','ABORTED','DRAFT_BUSY']);

export function parsePoolRequest(request) {
  assertConfigData(request);
  if (!request || typeof request !== 'object' || Array.isArray(request) || typeof request.action !== 'string' ||
      !Object.hasOwn(fields, request.action) || !isConfigId(request.activeConfigId) || !Number.isSafeInteger(request.revision) ||
      request.revision < 0 || Object.keys(request).some(key => !['action','activeConfigId','revision',...fields[request.action]].includes(key))) invalid();
  if (fields[request.action].includes('id') && (typeof request.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(request.id))) invalid();
  if (request.action === 'correct' && !isEvidence(request.outcome)) invalid();
  if (request.action === 'draft') {
    if (request.language !== undefined && !['en','zh'].includes(request.language)) invalid();
    if (!Array.isArray(request.targets) || !request.targets.length || request.targets.length > 512) invalid();
    const keys = request.targets.map(target => targetKey(normalizeModelTarget(target)));
    if (new Set(keys).size !== keys.length) invalid();
    if (Object.hasOwn(request, 'generator')) normalizeModelTarget(request.generator);
  }
  return request;
}

function liveSettingsForm(service) {
  try {
    const ns = service.settingsNamespace();
    if (typeof ns === 'string' && ns) {
      const rows = service.ctx.get('settings')?.describe?.({redactSecrets:true});
      const form = Array.isArray(rows) ? rows.find(row => row.ns === ns) : undefined;
      if (form?.applies === 'live') return form;
    }
  } catch { /* Do not expose host settings diagnostics through the RPC. */ }
  settingsUnavailable();
}

// The UI never passes a config body, file path or project to this endpoint.
// Compare the effective form with the live volatile value, including overrides.
function savedPool(service, request, signal) {
  signal.throwIfAborted();
  if (service.manager.closed || service.ctx.invocation?.peer?.principal?.kind !== 'owner') stale();
  const form = liveSettingsForm(service);
  if (form.revision !== request.revision || form.value?.ui?.activeConfigId !== request.activeConfigId) stale();
  const sets = normalizeConfigSets(form.value.ui);
  if (!isDeepStrictEqual(service.readConfigSource().ui, form.value.ui) ||
      (form.user?.ui !== undefined && !isDeepStrictEqual(sets, normalizeConfigSets(form.user.ui)))) layerMismatch();
  const pool = sets.configs.find(row => row.id === sets.activeConfigId)?.pool;
  if (!pool) stale();
  return {pool, capabilities:sets.capabilities};
}

// Never exported through model-facing tools, prompts, status or the journal.
// An item is a reason to review settings, never a policy patch or a score.
function suggestions(pool, capabilities, records) {
  const result = [], seen = new Set(), counts = new Map();
  for (const row of records) {
    if (row.disabled || !['insufficient','partial'].includes(row.outcome)) continue;
    const key = targetKey(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const item of pool.targets) {
    if (!item.enabled) continue;
    const target = modelTarget(item), key = JSON.stringify([item.provider,item.model]);
    if (!seen.has(key)) {
      seen.add(key);
      const card = capabilities.find(row => row.provider === item.provider && row.model === item.model);
      if (!card?.description && !card?.generated) result.push({kind:'missing', ...target});
    }
    if ((!item.cost || item.cost === 'unknown') && !item.pricing && item.billing !== 'free') result.push({kind:'cost', ...target});
    const count = counts.get(targetKey(target)) ?? 0;
    if (count >= 3) result.push({kind:'review', ...target, count});
  }
  return result;
}

function summary(service, request, signal) {
  const {pool, capabilities} = savedPool(service, request, signal);
  const scope = {targets:pool.targets.map(modelTarget), retentionDays:pool.retentionDays};
  let records = [], experienceUnavailable = false;
  try {
    const store = service.poolTools.store(true);
    if (request.action !== 'summary') {
      if (!store) stale();
      service.poolTools.manage(store, {...scope, action:request.action, id:request.id, outcome:request.outcome});
    }
    if (store) records = store.ownerRecords(scope);
  } catch (error) {
    if (request.action !== 'summary') throw error;
    experienceUnavailable = true;
  }
  return {records, suggestions:suggestions(pool, capabilities, records), ...(experienceUnavailable ? {experienceUnavailable} : {})};
}

function checkDraft(service, request, signal) {
  const {pool} = savedPool(service, request, signal);
  const enabled = new Set(pool.targets.filter(target => target.enabled).map(targetKey));
  if (request.targets.some(target => !enabled.has(targetKey(target)))) stale();
  // No parent exists on the settings page. Parent-only access or a native
  // default cannot authorize a paid call. The generator is never inferred.
  if (request.generator) {
    const generator = request.generator, health = settingsHealth(service);
    if (!enabled.has(targetKey(generator)) || health.authorization !== 'allowlist' || !authorized(generator, health.allowedRoutes)) {
      fail('DRAFT_AUTHORIZATION', 'No explicit authorization for this generator');
    }
  }
}

// resolveModelInfo alone can resolve arbitrary unlisted IDs on some hosts.
// Use the catalog's bounded, exact enumeration and reuse that observation, not
// a second metadata request. The draft builder projects only public fields.
async function listedAdapter(llm, request, signal) {
  const targets = request.generator ? [...request.targets, request.generator] : request.targets;
  const ids = new Map(), resolved = new Map();
  for (const {provider, model} of targets) {
    if (!ids.has(provider)) ids.set(provider, new Set());
    ids.get(provider).add(model);
  }
  const lookup = {
    listProviders:() => llm.listProviders(), listModels:provider => llm.listModels(provider),
    async resolveModelInfo(provider, model, abort) {
      const info = await llm.resolveModelInfo(provider, model, abort);
      resolved.set(JSON.stringify([provider,model]), info);
      return info;
    }
  };
  try {
    const {groups} = await loadModelCatalog(lookup, signal, {providerIds:ids, modelIdsByProvider:ids});
    for (const {provider, model, effort} of targets) {
      const entry = groups.find(row => row.id === provider)?.models.find(row => row.id === model);
      const efforts = entry?.reasoning?.efforts ?? [];
      if (!entry || (effort === null ? efforts.length > 0 : !efforts.some(row => row.id === effort))) invalid();
    }
  } catch { fail('DRAFT_METADATA', 'The exact model or effort was not confirmed by the catalog'); }
  return {
    resolveModelInfo:(provider, model) => resolved.get(JSON.stringify([provider,model])),
    prepareCall:(...args) => llm.prepareCall(...args)
  };
}

async function draft(service, request, signal) {
  const tools = service.poolTools;
  if (tools.generating) fail('DRAFT_BUSY', 'A draft is already in progress');
  tools.generating = true;
  try {
    const check = () => checkDraft(service, request, signal);
    check();
    const llm = await listedAdapter(service.ctx.llm, request, signal);
    check();
    const result = await buildAbilityDrafts({llm, targets:request.targets,
      generator:request.generator, language:request.language, signal, beforeGenerate:check});
    check();
    return result;
  } finally { tools.generating = false; }
}

export async function invokePoolRemote(service, input, signal) {
  const RemoteError = service.catalogRemoteError;
  if (!RemoteError) throw Error('Pool settings RPC is unavailable.');
  if (service.ctx.invocation?.peer?.principal?.kind !== 'owner') {
    throw new RemoteError('gateway/forbidden', 'Pool settings require the authenticated owner connection.', {});
  }
  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  try {
    const request = structuredClone(parsePoolRequest(input));
    service.catalogRequests.add(controller);
    return request.action === 'draft' ? await draft(service, request, combined) : summary(service, request, combined);
  } catch (error) {
    const code = combined.aborted ? 'ABORTED' : publicErrors.has(error?.code) ? error.code : 'POOL_UNAVAILABLE';
    throw new RemoteError('delegation-router/pool', 'Pool operation failed. Check the saved pool before trying again.', {code});
  } finally { service.catalogRequests?.delete(controller); }
}
