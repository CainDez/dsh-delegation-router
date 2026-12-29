import { fail } from './errors.js';

const evidence = ['first_pass', 'corrected', 'partial', 'insufficient'];
export const OUTCOMES = Object.freeze([...evidence, 'environment', 'cancelled', 'unknown']);
export const isEvidence = outcome => evidence.includes(outcome);
const counters = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'];
const count = n => Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0);
const identity = value => typeof value === 'string' && value.length > 0 && value.length <= 500 && value.trim() === value;
function unavailable() {
  fail('CHILD_EVIDENCE_UNAVAILABLE', 'Cannot attribute one persisted child activation to the exact selected model and effort');
}
function own(value, key) {
  if (!value || typeof value !== 'object') unavailable();
  const field = Object.getOwnPropertyDescriptor(value, key);
  if (field && !('value' in field)) unavailable();
  return field?.value;
}

// DSH TokenUsage separates cached and uncached input. Reasoning and the full
// provider total are not additional billable counters. Never copy raw metadata.
export function usageCounters(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const result = {};
  for (const key of counters) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field && key.startsWith('cache')) continue;
    if (!count(field?.value)) return;
    result[key] = field.value;
  }
  const sum = Object.values(result).reduce((a, b) => a + b, 0);
  const total = Object.getOwnPropertyDescriptor(value, 'totalTokens');
  if (count(sum) && (!total || total.value === sum)) return result;
}

function addUsage(result, data, attempt) {
  // A retry can leave only an assistant/attempt. As in AssistantStreamAttempt,
  // the latest usage chunk is the snapshot, not a list of additive deltas.
  let value = own(data, 'usage');
  if (attempt) {
    value = data.stream?.findLast(item => item.type === 'chunk' && item.chunk?.type === 'usage')?.chunk.usage;
  }
  const usage = usageCounters(value);
  if (!usage || attempt || data.interrupted) result.partial = true;
  if (!usage) return;
  for (const [key, n] of Object.entries(usage)) {
    result[key] = (result[key] ?? 0) + n;
    if (!count(result[key])) unavailable();
  }
}

function checkRoute(route, target, header = false) {
  if (own(route, 'provider') !== target.provider || own(route, 'model') !== target.model) unavailable();
  const reasoning = own(route, 'reasoningEffort'), effort = own(route, 'effort');
  if (header && (reasoning ?? effort ?? null) !== target.effort) unavailable();
  if (reasoning !== undefined && reasoning !== target.effort) unavailable();
  if (effort !== undefined && effort !== target.effort) unavailable();
}

// A single activation may have many steps, retries and changed tool headers.
// No run id is attached to its messages. Reject ambiguous turns and restores,
// even if every later request happened to use the same model.
function fold(events, offset, target, outcome) {
  const result = {};
  const requireNormal = outcome === undefined || isEvidence(outcome);
  let turn, step, lastStep, hasHeader = false, hasMessage = false, interrupted = false;
  let atFork = false, forkStepTurn, pendingHeader = false;
  const end = events.at(-1);
  const reason = end?.data?.reason?.kind;
  if (end?.type !== 'turn/end' || !['completed', 'error', 'aborted', 'interrupted', 'blocked', 'max-tokens'].includes(reason)) unavailable();
  if (reason !== 'completed' && requireNormal) unavailable();
  for (const [i, event] of events.entries()) {
    if (event?.seq !== offset + i || typeof event.type !== 'string') unavailable();
    const { type, data } = event;
    // buildForkSeed can close an inherited step/turn *after* its cut. These
    // synthetic closers do not describe a child activation or billable work.
    if (type === 'session/end-seed') {
      if (offset === 0 || i !== 0 || data.inherited !== true) unavailable();
      atFork = true;
    } else if (type === 'turn/start') {
      if (turn !== undefined || !count(data.turn) || forkStepTurn !== undefined) unavailable();
      atFork = false;
      turn = data.turn;
    } else if (type === 'turn/end') {
      if (atFork && data.reason?.kind === 'forked') {
        if (!count(data.turn) || (forkStepTurn !== undefined && forkStepTurn !== data.turn)) unavailable();
        atFork = false;
        forkStepTurn = undefined;
        continue;
      }
      if (i !== events.length - 1 || turn === undefined || turn !== data.turn || step !== undefined) unavailable();
    } else if (type === 'step/start') {
      if (turn === undefined || turn !== data.turn || step !== undefined || !count(data.step) ||
          (lastStep !== undefined && data.step !== lastStep + 1)) unavailable();
      step = data.step;
      hasMessage = false;
    } else if (type === 'step/end') {
      if (atFork && count(data.turn) && forkStepTurn === undefined) {
        forkStepTurn = data.turn;
        continue;
      }
      if (step === undefined || turn !== data.turn || step !== data.step) unavailable();
      if (!hasMessage) {
        if (reason === 'completed') unavailable();
        result.partial = true;
      }
      lastStep = step;
      step = undefined;
    } else if (type === 'request/header') {
      // A fresh fork inherits a baseline header, so its first own header can
      // legitimately say resume. A subsequent resume is never attributable.
      const reasons = hasHeader ? ['change', 'series'] : offset > 0 ? ['initial', 'resume'] : ['initial'];
      if (step === undefined || hasMessage || pendingHeader || !reasons.includes(data.reason)) unavailable();
      checkRoute(own(data.header, 'config'), target, true);
      hasHeader = true;
      pendingHeader = true;
    } else if (type === 'request/context') {
      if (!hasHeader || step === undefined || hasMessage) unavailable();
      checkRoute(data, target);
    } else if (type === 'assistant/message' || type === 'assistant/attempt') {
      if (!hasHeader || step === undefined || step !== data.step || turn !== data.turn || hasMessage) unavailable();
      if (type === 'assistant/message') {
        const route = own(data.message, 'source');
        if (own(route, 'kind') !== 'model') unavailable();
        checkRoute(route, target);
        if (data.interrupted) interrupted = true;
        hasMessage = true;
      }
      pendingHeader = false;
      addUsage(result, data, type === 'assistant/attempt');
    }
  }
  if (!hasHeader || turn === undefined || (interrupted && requireNormal)) unavailable();
  if (result.inputTokens === undefined) return undefined;
  if (!usageCounters(result)) unavailable();
  return result;
}

/** Read one owned, cold observation. Settlement is not task acceptance. */
export async function readUsage({ observeSession, childId, parentId, target, signal, outcome }) {
  if (!identity(childId) || !identity(parentId) || childId === parentId) fail('CHILD_SCOPE', 'Distinct child and parent identities are required');
  const expected = { provider: own(target, 'provider'), model: own(target, 'model'), effort: own(target, 'effort') };
  if (typeof observeSession !== 'function' || (outcome !== undefined && !OUTCOMES.includes(outcome)) || own(target, 'enabled') === false ||
      !identity(expected.provider) || !identity(expected.model) || (expected.effort !== null && !identity(expected.effort))) unavailable();
  let source;
  try {
    signal?.throwIfAborted();
    source = await observeSession(childId, { ...(signal ? { signal } : {}), projectionMode: 'none' });
    signal?.throwIfAborted();
    const { header, inheritedEventCount: offset, persistedEventCount: size, cursor, data } = source;
    if (header?.origin !== 'subagent' || header.id !== childId || header.parentSession !== parentId) {
      fail('CHILD_SCOPE', 'Child Session does not belong to this parent');
    }
    if (source.source !== 'prepared' || !count(offset) || !count(size) || offset >= size || size - offset > 100000 ||
        (header.isSeeded !== undefined && header.isSeeded !== (offset > 0)) || (cursor !== undefined && cursor !== size - 1)) unavailable();
    let events;
    if (typeof data?.readEvents === 'function') {
      if (data.seq !== size || data.inheritedEventCount !== offset || data.header?.id !== childId ||
          data.header.parentSession !== parentId || data.header.origin !== 'subagent') unavailable();
      events = await data.readEvents(offset, size);
    } else {
      // Older observation leases expose only their immutable contiguous cut.
      if (!Array.isArray(source.events) || source.events.length !== size) unavailable();
      events = source.events.slice(offset);
    }
    signal?.throwIfAborted();
    if (!Array.isArray(events) || events.length !== size - offset) unavailable();
    return fold(events, offset, expected, outcome);
  } finally {
    source?.[Symbol.dispose]?.();
  }
}
