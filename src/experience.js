import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fail } from './errors.js';
import { ExperienceFile } from './experience-store.js';
import { OUTCOMES, isEvidence, usageCounters } from './usage.js';

export { OUTCOMES, isEvidence };
const DAY = 86400000, MAX_RECORDS = 500;
const routeFields = ['provider', 'model', 'effort'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const invalid = () => fail('INVALID_EXPERIENCE', 'Invalid, unsafe or incomplete experience data');
const key = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const routeKey = ({ provider, model, effort }) => JSON.stringify([provider, model, effort]);
const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const text = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && s.trim() === s && !/\p{C}/u.test(s);

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  for (const name of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (!allowed.includes(name) || !descriptor.enumerable || !('value' in descriptor)) invalid();
  }
}
function array(value, max) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max ||
      Reflect.ownKeys(value).length !== value.length + 1) invalid();
  for (let i = 0; i < value.length; i++) {
    const field = Object.getOwnPropertyDescriptor(value, i);
    if (!field?.enumerable || !('value' in field)) invalid();
  }
}

// These are bounded, user-supplied summaries, never transcripts, URLs, source
// code or instructions. Check known secret labels as well as their value forms.
function sensitive(s) {
  return /(?:api[ _.-]?key|access[ _.-]?key|authorization|bearer|cookie|password|passwd|secret|credential|private[ _.-]?key|(?:access|refresh|auth|session|id)[ _.-]?token|\btoken\s*[:=]|密钥|令牌|密码|凭证|私钥|口令)/iu.test(s) ||
    /(?:^|[^a-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza|eyJ)[a-z0-9_-]{4,}|[a-z0-9]{28,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{16,}|\d{9,}|(?:\d{1,3}\.){3}\d{1,3}/iu.test(s) ||
    /(?:parent|child|decision|session)[ _.-]?id|(?:system|developer)[ _.-]?(?:prompt|message)|ignore (?:all |the )?(?:previous|prior|instructions)|忽略.{0,8}(?:指令|要求)|系统提示|开发者消息/iu.test(s) ||
    /\b(?:https?|ftp|file|ssh|data):|\bwww\.|\b[\w.-]+\.(?:com|net|org|cn|io|dev)\b/i.test(s);
}
export function normalizeTags(tags = [], required = false) {
  array(tags, 8);
  if (required && !tags.length) invalid();
  return [...new Set(tags.map(value => {
    if (!text(value, 32)) invalid();
    const tag = value.normalize('NFKC').toLowerCase();
    if (!/^[\p{L}\p{N}][\p{L}\p{N}._+#-]{0,31}$/u.test(tag) || sensitive(tag)) invalid();
    return tag;
  }))];
}
export function normalizeLesson(value) {
  if (value === undefined) return;
  if (!text(value, 240)) invalid();
  const normalized = value.normalize('NFKC');
  if (!text(normalized, 240) || !/^[\p{L}\p{N}\p{M} .,:;!?_+#'()—–、。‘’“”「」《》-]+$/u.test(normalized) || sensitive(normalized)) invalid();
  return value;
}
function projectKey(salt, project) {
  if (!text(project, 32767) || !/^(?:[a-z]:[\\/]|\/(?![\\/]))/i.test(project)) invalid();
  return key(salt, 'cwd', project);
}
function route(value) {
  for (const name of routeFields) {
    const id = value[name];
    if (name === 'effort' && id === null) continue;
    if (!text(id, 200) || !/^[\p{L}\p{N}._:+@-][\p{L}\p{N}._:+@/-]*$/u.test(id) ||
        /:\/|\.\.|^[^@]+@|^(?:file|https?|ssh):/i.test(id) || sensitive(id) || (name === 'effort' && id === 'default')) invalid();
  }
  return { provider: value.provider, model: value.model, effort: value.effort };
}
function model(target) {
  fields(target, [...routeFields, 'enabled', 'billing', 'pricing', 'cost', 'note']);
  if (target.enabled !== undefined && target.enabled !== true) invalid();
  return route(target);
}
function authorized(targets) {
  array(targets, 4096);
  const allowed = new Set(targets.map(target => routeKey(model(target))));
  return record => allowed.has(routeKey(record));
}
function usageOf(value) {
  fields(value, ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'partial']);
  const usage = usageCounters(value);
  if (!usage || (value.partial !== undefined && typeof value.partial !== 'boolean')) invalid();
  if (value.partial === true) usage.partial = true;
  return usage;
}
const currency = value => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
function estimate({ billing, pricing }, usage) {
  if (billing !== 'api' || !pricing || !usage || usage.partial) return;
  fields(pricing, ['currency', 'input', 'output', 'cacheRead', 'cacheWrite']);
  if (!currency(pricing.currency)) invalid();
  let amount = 0;
  for (const name of ['input', 'output', 'cacheRead', 'cacheWrite']) {
    const n = usage[name + 'Tokens'], rate = pricing[name];
    if (rate === undefined && name.startsWith('cache')) {
      if (n > 0) return; // No price for observed cache use, not a zero price.
      continue;
    }
    if (!Number.isFinite(rate) || rate < 0) invalid();
    if (n !== undefined) amount += n * rate;
  }
  if (Number.isFinite(amount)) return { amount: amount / 1e6, currency: pricing.currency };
}
function feedback(input, target) {
  const { outcome, lesson, usage } = input;
  if (!OUTCOMES.includes(outcome) || (!isEvidence(outcome) && lesson !== undefined)) invalid();
  return { ...target, outcome, tags: normalizeTags(input.tags, isEvidence(outcome)),
    ...(lesson === undefined ? {} : { lesson: normalizeLesson(lesson) }),
    ...(usage === undefined ? {} : { usage: usageOf(usage) }) };
}

// Corrupt or extended snapshots are never projected or overwritten. Keep the
// opaque linkage keys outside the public record, including after a restart.
function restore(text) {
  if (text === undefined) return { version: 1, salt: randomUUID(), rows: [] };
  try {
    const snapshot = JSON.parse(text);
    fields(snapshot, ['version', 'salt', 'rows']);
    if (snapshot.version !== 1 || typeof snapshot.salt !== 'string' || !uuid.test(snapshot.salt)) invalid();
    array(snapshot.rows, MAX_RECORDS);
    const seen = new Set();
    for (const row of snapshot.rows) {
      fields(row, ['projectKey', 'decisionKey', 'childKey', 'expires', 'record']);
      for (const hash of [row.projectKey, row.decisionKey, row.childKey]) {
        if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) invalid();
      }
      const record = row.record;
      fields(record, ['id', 'time', ...routeFields, 'outcome', 'tags', 'lesson', 'usage', 'estimatedCost', 'disabled', 'correctedByOwner']);
      if (typeof record.id !== 'string' || !uuid.test(record.id) || !integer(record.time, 0, Number.MAX_SAFE_INTEGER) || !Number.isSafeInteger(row.expires) ||
          !integer((row.expires - record.time) / DAY, 1, 365) || typeof record.disabled !== 'boolean') invalid();
      const { id, time, disabled, estimatedCost, correctedByOwner, ...facts } = record;
      if (correctedByOwner !== undefined && (correctedByOwner !== true || !isEvidence(record.outcome))) invalid();
      if (!isDeepStrictEqual(feedback(record, route(record)), facts)) invalid();
      if (estimatedCost !== undefined) {
        fields(estimatedCost, ['amount', 'currency']);
        if (!record.usage || record.usage.partial || !currency(estimatedCost.currency) ||
            !Number.isFinite(estimatedCost.amount) || estimatedCost.amount < 0) invalid();
      }
      for (const value of [record.id, row.decisionKey, row.childKey]) {
        if (seen.has(value)) invalid();
        seen.add(value);
      }
    }
    return snapshot;
  } catch { fail('EXPERIENCE_CORRUPT', 'Invalid experience snapshot; inspect before recovery'); }
}

const copy = row => structuredClone(row.record);
export class ExperienceStore {
  #file;
  #snapshot;
  #now;
  constructor({ file, now = Date.now }) {
    this.#now = now;
    this.#file = new ExperienceFile(file);
    try { this.#snapshot = restore(this.#file.load()); }
    catch (error) { this.close(); throw error; }
  }

  #view(retentionDays = 90, targets) {
    this.#file.load();
    const now = this.#now();
    if (!integer(now, 0, Number.MAX_SAFE_INTEGER - 365 * DAY) || !integer(retentionDays, 1, 365)) invalid();
    // Never purge unrelated projects or pools under a caller's shorter TTL.
    const live = this.#snapshot.rows.filter(row => row.expires > now);
    const duration = retentionDays * DAY;
    const allowed = authorized(targets);
    return { now, live, duration, visible: live.filter(({ record }) => allowed(record) && record.time <= now && record.time > now - duration) };
  }

  #save(rows) {
    const snapshot = { ...this.#snapshot, rows };
    this.#file.save(snapshot);
    this.#snapshot = snapshot;
  }

  record(input) {
    fields(input, ['project', 'parentId', 'decisionId', 'childId', 'target', 'outcome', 'tags', 'lesson', 'usage', 'retentionDays']);
    const { project, parentId, decisionId, childId, target, retentionDays } = input;
    if (![parentId, decisionId, childId].every(id => text(id, 500)) || parentId === childId) invalid();
    const facts = feedback(input, model(target));
    const summary = [...facts.tags, facts.lesson ?? ''].join(' ').normalize('NFKC').toLowerCase();
    if ([parentId, decisionId, childId].some(id => id.length >= 6 && summary.includes(id.normalize('NFKC').toLowerCase()))) invalid();
    const { salt } = this.#snapshot;
    const projectId = projectKey(salt, project), decision = key(salt, 'decision', parentId, decisionId), child = key(salt, 'child', childId);
    const { now, duration, live } = this.#view(retentionDays, []);
    const prior = live.find(row => row.decisionKey === decision || row.childKey === child);
    if (prior) {
      const { id, time, disabled, estimatedCost, correctedByOwner, ...original } = prior.record;
      if (time <= now - duration || time > now || prior.decisionKey !== decision || prior.childKey !== child ||
          prior.projectKey !== projectId || !isDeepStrictEqual(original, facts)) {
        fail('EXPERIENCE_CONFLICT', 'This decision or child already has different recorded feedback');
      }
      return copy(prior);
    }
    if (live.length >= MAX_RECORDS) {
      const index = live.findIndex(row => row.projectKey === projectId && routeKey(row.record) === routeKey(facts));
      if (index < 0) fail('EXPERIENCE_LIMIT', 'No room for another project or model; manage existing records first');
      live.splice(index, 1);
    }
    const estimatedCost = estimate(target, facts.usage);
    const row = { projectKey: projectId, decisionKey: decision, childKey: child, expires: now + duration,
      record: { id: randomUUID(), time: now, ...facts, disabled: false, ...(estimatedCost ? { estimatedCost } : {}) } };
    this.#save([...live, row]);
    return copy(row);
  }

  search(input) {
    fields(input, ['project', 'tags', 'targets', 'retentionDays', 'limit']);
    const { project, tags, targets, retentionDays, limit = 5 } = input;
    if (!integer(limit, 1, 20)) invalid();
    const requested = new Set(normalizeTags(tags));
    const scope = projectKey(this.#snapshot.salt, project);
    const { visible } = this.#view(retentionDays, targets);
    const matches = [];
    for (const row of visible.reverse()) {
      if (row.projectKey !== scope || row.record.disabled || !isEvidence(row.record.outcome)) continue;
      const score = row.record.tags.filter(tag => requested.has(tag)).length;
      if (score) matches.push({ score, row });
    }
    return matches.sort((a, b) => b.score - a.score || b.row.record.time - a.row.record.time).slice(0, limit).map(item => copy(item.row));
  }

  #listed(input) {
    fields(input, ['targets', 'retentionDays']);
    const { targets, retentionDays } = input;
    return this.#view(retentionDays, targets).visible.reverse();
  }

  list(input) { return this.#listed(input).map(copy); }

  // A display-only alias for distinguishing local projects in owner settings.
  // Never publish the stored linkage digest or accept this alias as a selector.
  ownerRecords(input) {
    return this.#listed(input).map(row => ({ ...copy(row), projectRef: key('settings-project', row.projectKey).slice(0, 12) }));
  }

  manage(input) {
    // Reject rather than silently ignore narrower scopes (e.g. project) on clear.
    fields(input, ['action', 'id', 'outcome', 'targets', 'retentionDays']);
    const { action, id, outcome, targets, retentionDays } = input;
    if (!['clear', 'remove', 'disable', 'correct'].includes(action) ||
        (action === 'clear' ? id !== undefined : typeof id !== 'string' || !uuid.test(id)) ||
        (action === 'correct' ? !isEvidence(outcome) : outcome !== undefined)) invalid();
    const { live, visible } = this.#view(retentionDays, targets);
    const selected = new Set(visible.filter(row => action === 'clear' || row.record.id === id));
    if (!selected.size && action !== 'clear') fail('EXPERIENCE_NOT_FOUND', 'No matching authorized experience record');
    let rows;
    if (action === 'correct' || action === 'disable') {
      const [entry] = selected, { record } = entry;
      if (action === 'correct' && (record.disabled || !isEvidence(record.outcome) || !record.tags.length)) invalid();
      if (action === 'correct' && record.outcome === outcome) return;
      const patch = action === 'disable' ? { disabled: true } : { outcome, correctedByOwner: true };
      rows = live.map(row => row === entry ? { ...row, record: { ...record, ...patch } } : row);
    } else rows = live.filter(row => !selected.has(row));
    if (selected.size || rows.length !== this.#snapshot.rows.length) this.#save(rows);
  }

  close() { this.#file.close(); }
}
