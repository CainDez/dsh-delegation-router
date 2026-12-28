import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { initialConfig, normalizeConfigSets } from './config.js';
import { fail } from './errors.js';
import { loadModelCatalog } from './model-catalog.js';

const TOOL = 'delegation_config';
const PREVIEW_TTL_MS = 15 * 60 * 1000;
const CATALOG_PAGE = 50;
const ACTION_FIELDS = {
  inspect: ['preset_id'], catalog: ['provider', 'query', 'offset'],
  preview: ['preset_id', 'candidates', 'default_candidate_id', 'roles'], apply: ['preview_id'],
};

const candidateFields = {
  id: { type: 'string', required: true }, name: { type: 'string', required: true },
  provider: { type: 'string', required: true }, model: { type: 'string', required: true },
  effort: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true, description: 'Exact advertised effort, or null only for a model with no configurable effort.' },
  description: { type: 'string' },
};

// DSH's defineTool DSL rejects JSON Schema length, pattern and item limits.
// normalizeConfigSets enforces them on the complete resulting preset.
const roleLevelFields = {
  name: { type: 'string', required: true, description: 'Unique level name within this role, 1–80 characters.' },
  criteria: { type: 'string', required: true, description: 'How to identify this difficulty, 1–500 characters.' },
  candidateId: { type: 'string', required: true, description: 'Exact candidate ID in the resulting target preset.' },
};

const roleFields = {
  id: { type: 'string', required: true, description: 'Stable ID, 1–120 ASCII letters, digits or ._-; start with a letter or digit.' },
  name: { type: 'string', required: true, description: 'Unique role name within this preset, 1–120 characters.' },
  description: { type: 'string', description: 'Scope of this role, up to 500 characters.' },
  handoff: { type: 'string', description: 'Escalation or handoff guidance, up to 500 characters.' },
  levels: { type: 'array', required: true, description: '1–8 levels ordered by increasing difficulty. Use just one if undivided.',
    items: { type: 'object', additionalProperties: false, properties: roleLevelFields } },
};

export const sessionConfigParameters = {
  action: { type: 'string', required: true, enum: Object.keys(ACTION_FIELDS) },
  preset_id: { type: 'string', description: 'inspect/preview: exact preset ID; defaults to the active preset.' },
  provider: { type: 'string', description: 'catalog: optional exact provider ID.' },
  query: { type: 'string', description: 'catalog: optional case-insensitive model ID/name search. Omit filters to read the full host catalog.' },
  offset: { type: 'integer', description: 'catalog: continue at nextOffset, if returned.' },
  candidates: { type: 'array', description: 'preview: complete replacement list; retain IDs for edits, omitted IDs are removed. Send with default_candidate_id, or omit both to keep them.',
    items: { type: 'object', additionalProperties: false, properties: candidateFields } },
  default_candidate_id: { oneOf: [{ type: 'string' }, { type: 'null' }], description: 'preview: when replacing candidates, send a local candidate ID, or null to clear when allowed.' },
  roles: { type: 'array', description: 'preview: complete replacement of this preset’s role mappings (up to 32). Omit to retain existing mappings, or use [] to clear. May be sent alone.',
    items: { type: 'object', additionalProperties: false, properties: roleFields } },
  preview_id: { type: 'string', description: 'apply: exact unexpired preview ID from this conversation; requires Full access or one-time approval.' },
};

function requestOf(args) {
  const action = args?.action;
  if (!Object.hasOwn(ACTION_FIELDS, action) || Object.keys(args).some(key => key !== 'action' && !ACTION_FIELDS[action].includes(key))) {
    fail('INVALID_CONFIG_REQUEST', 'Use only the parameters for the selected configuration action.');
  }
  for (const key of ['preset_id', 'provider', 'query', 'preview_id']) {
    const value = args[key];
    if (value !== undefined && (typeof value !== 'string' || !value || value.trim() !== value || value.length > 200 || /[\x00-\x1f\x7f]/.test(value))) {
      fail('INVALID_CONFIG_REQUEST', 'Invalid ' + key + '.');
    }
  }
  if (args.offset !== undefined && (!Number.isSafeInteger(args.offset) || args.offset < 0)) fail('INVALID_CONFIG_REQUEST', 'Invalid catalog offset.');
  if (action === 'preview') {
    const candidates = Object.hasOwn(args, 'candidates'), defaultId = Object.hasOwn(args, 'default_candidate_id');
    const roles = Object.hasOwn(args, 'roles');
    if (candidates !== defaultId || (candidates && (!Array.isArray(args.candidates) ||
      (args.default_candidate_id !== null && typeof args.default_candidate_id !== 'string')))) {
      fail('INVALID_CONFIG_REQUEST', 'Preview requires candidates and an explicit default_candidate_id (ID or null) together.');
    }
    if ((!roles && !candidates) || (roles && !Array.isArray(args.roles))) {
      fail('INVALID_CONFIG_REQUEST', 'Preview requires a roles array, a candidates/default_candidate_id pair, or both.');
    }
  }
  if (action === 'apply' && args.preview_id === undefined) fail('INVALID_CONFIG_REQUEST', 'Apply requires the exact preview_id.');
  return args;
}

function targetOf(sets, id = sets.activeConfigId) {
  const preset = sets.configs.find(row => row.id === id);
  if (!preset) fail('PRESET_NOT_FOUND', 'The exact preset ID does not exist; no fallback preset was selected.');
  return preset;
}

function roleChangesOf(before, after) {
  const old = new Map((before ?? []).map(role => [role.id, role]));
  const next = new Map((after ?? []).map(role => [role.id, role]));
  const orderBefore = [...old.keys()], orderAfter = [...next.keys()];
  const changed = [];
  for (const [id, role] of next) {
    const previous = old.get(id);
    if (!previous || isDeepStrictEqual(previous, role)) continue;
    const entry = { id };
    for (const field of ['name', 'description', 'handoff']) {
      const before = previous[field] ?? null, after = role[field] ?? null;
      if (before !== after) entry[field] = { before, after };
      else if (Object.hasOwn(previous, field) !== Object.hasOwn(role, field)) {
        entry[field] = { before, after, present: { before: Object.hasOwn(previous, field), after: Object.hasOwn(role, field) } };
      }
    }
    const levels = [];
    for (let index = 0; index < Math.max(previous.levels.length, role.levels.length); index++) {
      const oldLevel = previous.levels[index] ?? null, newLevel = role.levels[index] ?? null;
      if (!isDeepStrictEqual(oldLevel, newLevel)) levels.push({ level: index + 1, before: oldLevel, after: newLevel });
    }
    if (levels.length) entry.levels = levels;
    changed.push(entry);
  }
  return {
    added: [...next.values()].filter(role => !old.has(role.id)), changed,
    removed: [...old.values()].filter(role => !next.has(role.id)),
    ...(!isDeepStrictEqual(orderBefore, orderAfter) ? { order: { before: orderBefore, after: orderAfter } } : {}),
    ...((before === undefined) !== (after === undefined) ? { present: { before: before !== undefined, after: after !== undefined } } : {}),
  };
}

function changesOf(before, after) {
  const old = new Map(before.candidates.map(profile => [profile.id, profile]));
  const next = new Map(after.candidates.map(profile => [profile.id, profile]));
  const orderBefore = [...old.keys()], orderAfter = [...next.keys()];
  return {
    added: after.candidates.filter(profile => !old.has(profile.id)),
    changed: after.candidates.filter(profile => old.has(profile.id) && !isDeepStrictEqual(old.get(profile.id), profile))
      .map(profile => ({ before: old.get(profile.id), after: profile })),
    removed: before.candidates.filter(profile => !next.has(profile.id)),
    default: { before: before.defaultCandidateId ?? null, after: after.defaultCandidateId ?? null },
    ...(!isDeepStrictEqual(orderBefore, orderAfter) ? { order: orderAfter } : {}),
    ...(!isDeepStrictEqual(before.roles, after.roles) ? { roles: roleChangesOf(before.roles, after.roles) } : {}),
  };
}

async function validateCatalog(llm, candidates, signal) {
  if (!candidates?.length) return;
  const modelIdsByProvider = new Map();
  for (const { provider, model } of candidates) {
    if (!modelIdsByProvider.has(provider)) modelIdsByProvider.set(provider, new Set());
    modelIdsByProvider.get(provider).add(model);
  }
  const catalog = await loadModelCatalog(llm, signal, { providerIds: modelIdsByProvider, modelIdsByProvider });
  const models = new Map(catalog.groups.map(group => [group.id, new Map(group.models.map(model => [model.id, model]))]));
  for (const { id, provider, model, effort } of candidates) {
    const match = models.get(provider)?.get(model);
    if (!match) fail('CONFIG_ROUTE_UNAVAILABLE', `Could not verify the exact provider and model for profile ${JSON.stringify(id)} in the live catalog.`);
    const efforts = match.reasoning?.efforts ?? [];
    if (effort === null ? efforts.length !== 0 : !efforts.some(level => level.id === effort)) {
      fail('CONFIG_EFFORT_UNAVAILABLE', `Profile ${JSON.stringify(id)} does not use an exact advertised effort for that model.`);
    }
  }
}

export class SessionConfig {
  #previews = new WeakMap();
  #closed = false;
  #lifetime = new AbortController();

  constructor({ llm, getSettings, getApproval, getNamespace, readLiveUi, assertCaller, now = Date.now, identity = value => value, accessMode = () => undefined }) {
    Object.assign(this, { llm, getSettings, getApproval, getNamespace, readLiveUi, assertCaller, now, identity, accessMode });
  }

  close() { this.#closed = true; this.#lifetime.abort(); this.#previews = new WeakMap(); }

  #admit(exec, signal) {
    if (this.#closed) fail('CONFIG_TOOL_UNAVAILABLE', 'The configuration tool has been unloaded.');
    this.assertCaller(exec);
    signal.throwIfAborted();
  }

  #read(settings = this.getSettings()) {
    const ns = this.getNamespace();
    if (!ns || typeof settings?.describe !== 'function' || typeof settings?.mutate !== 'function' || settings.writable === false) {
      fail('CONFIG_TOOL_UNAVAILABLE', 'The profile does not provide the native Settings form and revisioned save for this plugin.');
    }
    let form;
    try { form = settings.describe({ redactSecrets: true }).find(row => row.ns === ns); }
    catch { fail('CONFIG_TOOL_UNAVAILABLE', 'Could not read the profile Settings form.'); }
    const schema = form?.schema;
    const fields = schema?.refs?.[schema.uid]?.dict ?? schema?.dict;
    if (!Number.isSafeInteger(form?.revision) || form.revision < 0 || form.applies !== 'live' ||
      !form.value || typeof form.value !== 'object' || !fields || !Object.hasOwn(fields, 'ui')) {
      fail('CONFIG_TOOL_UNAVAILABLE', 'No live revisioned Settings form was found for this plugin.');
    }
    // A detached baseline prevents any adapter or later call from mutating the preview.
    const raw = form.value.ui;
    normalizeConfigSets(raw); // Check descriptors before structuredClone.
    return { settings, ns, revision: form.revision, raw: structuredClone(raw) };
  }

  #assertUnchanged(base) {
    const current = this.#read();
    if (this.identity(current.settings) !== this.identity(base.settings) || current.ns !== base.ns || current.revision !== base.revision || !isDeepStrictEqual(current.raw, base.raw)) {
      fail('CONFIG_PREVIEW_STALE', 'Settings changed after the preview. Read the preset and prepare a new preview; nothing was written.');
    }
  }

  async execute(rawArgs, exec) {
    const signal = exec?.signal ? AbortSignal.any([exec.signal, this.#lifetime.signal]) : this.#lifetime.signal;
    this.#admit(exec, signal);
    const args = requestOf(rawArgs);
    const agent = exec.agent;
    if (args.action === 'catalog') {
      const catalog = await loadModelCatalog(this.llm, signal, { providerIds: args.provider ? new Set([args.provider]) : undefined });
      this.#admit(exec, signal);
      const query = args.query?.toLowerCase();
      const matches = catalog.groups.flatMap(group => group.models.filter(model => !query || model.id.toLowerCase().includes(query) || model.name.toLowerCase().includes(query))
        .map(model => ({ provider: group.id, providerName: group.name, model: model.id, name: model.name,
          efforts: model.reasoning?.efforts.length ? model.reasoning.efforts : [{ id: null }], defaultEffort: model.reasoning?.defaultEffort ?? null })));
      const offset = args.offset ?? 0;
      return { action: 'catalog', models: matches.slice(offset, offset + CATALOG_PAGE), total: matches.length,
        nextOffset: offset + CATALOG_PAGE < matches.length ? offset + CATALOG_PAGE : null, failures: catalog.failures };
    }
    if (args.action === 'apply') return this.#apply(args.preview_id, exec, signal);
    const base = this.#read();
    const sets = base.raw === undefined ? initialConfig() : base.raw;
    const preset = targetOf(sets, args.preset_id);
    const title = preset.name.trim();
    if (args.action === 'inspect') return { action: 'inspect', revision: base.revision, activePresetId: sets.activeConfigId,
      enabled: sets.enabled ?? false, presets: sets.configs.map(({ id, name }) => ({ id, name: name.trim() })), preset: { ...preset, name: title } };

    this.#previews.delete(agent);
    const replaceCandidates = Object.hasOwn(args, 'candidates'), replaceRoles = Object.hasOwn(args, 'roles');
    const proposed = { ...preset };
    if (replaceCandidates) {
      proposed.candidates = args.candidates;
      if (args.default_candidate_id === null) delete proposed.defaultCandidateId;
      else proposed.defaultCandidateId = args.default_candidate_id;
    }
    if (replaceRoles) proposed.roles = args.roles;
    const next = { ...sets, configs: sets.configs.map(row => row.id === preset.id ? proposed : row) };
    // Validate the resulting entire preset map (including references) but adopt only the submitted fields.
    const replacement = targetOf(normalizeConfigSets(next), preset.id);
    if (replaceCandidates) proposed.candidates = replacement.candidates;
    if (replaceRoles) proposed.roles = replacement.roles;
    const changes = changesOf(preset, proposed);
    const candidatesChanged = changes.added.length || changes.changed.length || changes.removed.length || changes.order;
    const defaultChanged = changes.default.before !== changes.default.after;
    const target = { id: preset.id, name: title };
    if (!candidatesChanged && !defaultChanged && !changes.roles) {
      return { action: 'preview', state: 'no-change', target, changes };
    }
    const reason = `保存委派预设 ${JSON.stringify(target.name)} (${target.id}) 的一次性变更；不修改其他预设、开关或配额。\n${JSON.stringify(changes)}`;
    if (Buffer.byteLength(reason, 'utf8') > 16384) fail('CONFIG_PREVIEW_TOO_LARGE', 'The exact approval summary is too large. Split the edits into smaller changes.');
    const pending = {};
    this.#previews.set(agent, pending);
    const candidates = candidatesChanged || defaultChanged ? proposed.candidates : undefined;
    await validateCatalog(this.llm, candidates, signal);
    this.#admit(exec, signal);
    if (this.#previews.get(agent) !== pending) fail('CONFIG_PREVIEW_STALE', 'A newer preview replaced this request.');
    this.#assertUnchanged(base);
    const id = randomUUID();
    this.#previews.set(agent, { id, base, reason, target, next, candidates, expiresAt: this.now() + PREVIEW_TTL_MS });
    return { action: 'preview', state: 'not-saved', previewId: id, target, changes, expiresInSeconds: PREVIEW_TTL_MS / 1000 };
  }

  async #apply(id, exec, signal) {
    const plan = this.#previews.get(exec.agent);
    if (!plan || plan.id !== id || plan.expiresAt <= this.now()) fail('CONFIG_PREVIEW_REQUIRED', 'This conversation has no matching unexpired preview.');
    this.#previews.delete(exec.agent); // One attempt, including rejection, conflict or an unknown write result.
    this.#assertUnchanged(plan.base);
    const full = this.accessMode(exec.agent) === 'danger-full-access';
    const approval = full ? undefined : this.getApproval();
    if ((!full && typeof approval?.request !== 'function') || typeof exec.token !== 'symbol' || typeof exec.callId !== 'string' || !exec.callId) {
      fail('CONFIG_APPROVAL_UNAVAILABLE', 'A native tool execution and Full access or one-time approval are required.');
    }
    const approvalSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, plan.expiresAt - this.now()))]);
    if (!full) {
      let decision;
      try { decision = await approval.request({ agent: exec.agent, toolName: TOOL, callId: exec.callId, reason: plan.reason, signal: approvalSignal }); }
      catch { fail('CONFIG_APPROVAL_UNAVAILABLE', 'DSH did not confirm the approval; nothing was written.'); }
      this.#admit(exec, approvalSignal);
      if (decision !== 'allowed-once' || this.identity(this.getApproval()) !== this.identity(approval)) fail('CONFIG_NOT_APPROVED', 'DSH did not grant one-time approval; nothing was written.');
    }
    await validateCatalog(this.llm, plan.candidates, approvalSignal);
    this.#admit(exec, approvalSignal);
    this.#assertUnchanged(plan.base);
    if (full ? this.accessMode(exec.agent) !== 'danger-full-access' : this.identity(this.getApproval()) !== this.identity(approval)) {
      fail('CONFIG_NOT_APPROVED', 'Host authorization changed; nothing was written.');
    }
    const { settings, ns, revision } = plan.base;
    try { await settings.mutate(ns, [{ op: 'set', path: ['ui'], value: plan.next }], revision); }
    catch (error) {
      if (error?.code === 'SETTINGS_CONFLICT') fail('CONFIG_PREVIEW_STALE', 'Settings changed before the write. Nothing was overwritten; prepare a new preview.');
      if (error?.code === 'CONFIG_BUSY') fail('CONFIG_BUSY', 'Routing is busy. Nothing was written; prepare a new preview after it settles.');
      fail('CONFIG_SAVE_UNVERIFIED', 'The save was not verified. Inspect the preset before deciding what to do; do not retry automatically.');
    }
    try {
      const receipt = this.#read();
      if (this.identity(receipt.settings) !== this.identity(settings) || receipt.revision <= revision || !isDeepStrictEqual(receipt.raw, plan.next) ||
        !isDeepStrictEqual(this.readLiveUi(), plan.next)) throw Error();
      return { action: 'apply', state: 'saved', target: plan.target, revision: receipt.revision };
    } catch {
      fail('CONFIG_SAVE_UNVERIFIED', 'The write returned without a verified live Settings receipt. Inspect before retrying.');
    }
  }
}
