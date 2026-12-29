import { randomUUID } from 'node:crypto';
import { assertConfigData } from './config.js';
import { fail } from './errors.js';

const uuid = value => typeof value === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(value);
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 500 && !/[\x00-\x1f\x7f]/.test(value);

// A notification is not a grant. Replay can reconstruct only the address of
// a review call, never the owner form, submit key, or any executable plan.
export function reviewProjection(z) {
  const viewSchema = z.object({ callId: z.string(), previewId: z.string() }).strict().nullable();
  return {
    key: 'delegationRouterReview', stateVersion: 1,
    stateSchema: z.object({ start: z.number().int().nonnegative(), current: viewSchema }).strict(),
    init: (_, start) => ({ start, current: null }),
    apply(state, event) {
      if (event.seq < state.start) return state;
      if (event.type === 'tool/call' && event.data.name === 'delegation_config' && id(event.data.callId)) {
        let args;
        try { args = JSON.parse(event.data.arguments); } catch { return state; }
        if (args?.action === 'review' && uuid(args.preview_id)) {
          return { ...state, current: { callId: event.data.callId, previewId: args.preview_id } };
        }
      }
      if (state.current && (event.type === 'turn/end' || (event.type === 'tool/result' &&
          event.data.message.toolCallId === state.current.callId))) return { ...state, current: null };
      return state;
    },
    wire: { viewSchema, summary: false, view: state => state.current },
  };
}

export function parseReviewRequest(request) {
  assertConfigData(request);
  if (!request || Array.isArray(request) || !['peek', 'save', 'cancel'].includes(request.action) ||
      !id(request.sessionId) || !id(request.callId) || !uuid(request.previewId) ||
      (request.action === 'peek' ? Object.hasOwn(request, 'formKey') : !uuid(request.formKey)) ||
      Object.keys(request).some(k => !['action', 'sessionId', 'callId', 'previewId', 'formKey'].includes(k))) {
    fail('INVALID_REVIEW_REQUEST', 'Invalid settings form request.');
  }
  return request;
}

const known = new Set(['CONFIG_PREVIEW_STALE', 'CONFIG_PREVIEW_REQUIRED', 'CONFIG_LAYER_MISMATCH', 'CONFIG_BUSY',
  'CONFIG_SAVE_UNVERIFIED', 'CONFIG_ROUTE_UNAUTHORIZED', 'AUTHORIZATION_UNAVAILABLE', 'CONFIG_ROUTE_UNAVAILABLE',
  'CONFIG_EFFORT_UNAVAILABLE', 'CONFIG_TOOL_UNAVAILABLE', 'CONFIG_NOT_APPROVED']);

/** The pending Settings document belongs to exactly one live root. Only the
 * authenticated owner RPC below may submit it, once, without patch parameters. */
export class SettingsReviews {
  #pending = new WeakMap();

  supersede(agent) {
    const form = this.#pending.get(agent);
    if (form?.saving) fail('CONFIG_BUSY', 'A Settings write is in progress. Inspect after it completes.');
    form?.finish({ state: 'superseded' });
  }

  open(agent, callId, preview, ttl, signal, save) {
    this.supersede(agent);
    signal.throwIfAborted();
    return new Promise(resolve => {
      const lifetime = new AbortController();
      const finish = result => {
        if (this.#pending.get(agent) !== form) return;
        this.#pending.delete(agent);
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        resolve(structuredClone({ ...result, action: 'review' }));
      };
      const stop = state => {
        lifetime.abort();
        // A dispatched CAS can still complete; never label it cancelled.
        if (!form.saving) finish({ state });
      };
      const abort = () => stop('cancelled');
      const timer = setTimeout(() => stop('expired'), Math.max(0, ttl));
      const form = { callId, preview, formKey: randomUUID(), deadline: Date.now() + ttl,
        signal: lifetime.signal, finish, save, saving: false };
      this.#pending.set(agent, form);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  async handle(agent, request, signal, assertOwner) {
    assertOwner();
    signal?.throwIfAborted();
    const form = this.#pending.get(agent);
    if (!form || form.preview.previewId !== request.previewId || form.callId !== request.callId || form.saving ||
        form.deadline <= Date.now() || form.signal.aborted) return { state: 'unavailable' };
    if (request.action === 'peek') return { state: 'ready', preview: structuredClone(form.preview),
      formKey: form.formKey, remainingMs: form.deadline - Date.now() };
    if (request.formKey !== form.formKey) return { state: 'unavailable' };
    if (request.action === 'cancel') {
      form.finish({ state: 'cancelled' });
      return { state: 'cancelled' };
    }
    if (request.action !== 'save') return { state: 'unavailable' };
    form.saving = true;
    let result;
    try {
      const combined = signal ? AbortSignal.any([signal, form.signal]) : form.signal;
      result = await form.save(combined, () => {
        assertOwner();
        if (form.deadline <= Date.now() || this.#pending.get(agent) !== form) fail('CONFIG_PREVIEW_REQUIRED', 'Expired review.');
      });
    } catch (error) {
      const code = known.has(error?.code) ? error.code : 'CONFIG_SAVE_UNVERIFIED';
      result = { state: code === 'CONFIG_SAVE_UNVERIFIED' ? 'unverified' : 'not-saved', code };
    }
    form.finish(result);
    return { ...result, action: 'review' };
  }
}

export async function invokeReviewRemote(service, request, signal) {
  const RemoteError = service.catalogRemoteError;
  if (!RemoteError) throw Error('Settings form unavailable.');
  const requireOwner = () => {
    if (service.ctx.invocation?.peer?.principal?.kind !== 'owner') {
      throw new RemoteError('gateway/forbidden', 'Only the authenticated profile owner can access this form.', {});
    }
  };
  requireOwner();
  try {
    parseReviewRequest(request);
    const agent = service.ctx.agents.get(request.sessionId);
    if (!agent || agent.id !== request.sessionId || !service.settingsReviews) return { state: 'unavailable' };
    return await service.settingsReviews.handle(agent, request, signal, () => {
      requireOwner();
      service.assertRoot(agent);
    });
  } catch {
    throw new RemoteError('delegation-router/review', 'Could not verify this owner settings form.', {});
  }
}
