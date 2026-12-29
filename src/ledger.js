import { fail } from './errors.js';
import { isConfigId } from './config.js';
// Historical audit records retain their original attribution, not a live selector.
const isAuditLevel = value => Number.isSafeInteger(value) && value >= 1 && value <= 8;
const RECORD_FIELDS = new Set(['decisionId','parentId','policyRevision','modelId','candidateId','provider','model','effort','kind','status','time','childId','code','settlement','entry','routingReason','roleId','level']);
/** Synchronous reservation transitions are atomic on the host's JS event loop. */
export class ReservationLedger {
  parents = new Map();
  constructor(limits) { this.limits = limits; }
  isPaused(id) { return this.parents.get(id)?.paused === true; }
  state(id) { if (!this.parents.has(id)) this.parents.set(id, { active: new Map(), paused: false }); return this.parents.get(id); }
  recover(records) {
    const decisions = new Map();
    const transitions={intent:new Set(['accepted','rejected','unknown']),accepted:new Set(['settled','unknown']),unknown:new Set([]),rejected:new Set([]),settled:new Set([])};
    for (const r of records) {
      if (!r || typeof r.decisionId !== 'string' || !r.decisionId || typeof r.parentId !== 'string' || !r.parentId || !Object.hasOwn(transitions,r.status)) fail('AUDIT_CORRUPT', 'Invalid audit record');
      if (typeof r.candidateId !== 'string' || !r.candidateId || r.candidateId.length > 120 || r.kind !== 'subagent' || Object.keys(r).some(key => !RECORD_FIELDS.has(key))) fail('AUDIT_FORMAT_UNSUPPORTED','Invalid fixed-candidate audit record fields');
      if (r.entry === undefined ? r.routingReason !== undefined : !['subagent','subagent_fork'].includes(r.entry) || !['default-candidate','explicit-candidate'].includes(r.routingReason)) fail('AUDIT_FORMAT_UNSUPPORTED','Invalid native routing audit attribution');
      if ((Object.hasOwn(r,'roleId') || Object.hasOwn(r,'level')) &&
          (r.entry !== undefined || !isConfigId(r.roleId) || !isAuditLevel(r.level))) fail('AUDIT_FORMAT_UNSUPPORTED','Invalid role-level audit attribution');
      const previous=decisions.get(r.decisionId);
      if (!previous && r.status!=='intent') fail('AUDIT_CORRUPT','Decision history must begin with intent');
      if (previous) {
        if(!transitions[previous.status].has(r.status)) fail('AUDIT_CORRUPT','Invalid audit state transition');
        for(const field of ['parentId','policyRevision','modelId','provider','model','effort','kind','candidateId','entry','routingReason','roleId','level']) if(previous[field]!==r[field]) fail('AUDIT_CORRUPT','Audit decision identity changed');
        if(previous.childId!==undefined && previous.childId!==r.childId && r.status!=='unknown') fail('AUDIT_CORRUPT','Audit child identity changed');
      }
      decisions.set(r.decisionId, r);
    }
    const unresolved = new Set();
    for (const r of decisions.values()) {
      if (['intent','accepted','unknown'].includes(r.status)) { this.pause(r.parentId); unresolved.add(r.decisionId); }
    }
    return unresolved;
  }
  reserve(id, modelId) {
    const s = this.state(id), l = this.limits;
    if (s.paused) fail('RECOVERY_REQUIRED', 'Previous child creation has unresolved state; use native status tools and reconcile before new routed work');
    // DSH owns tree-wide capacity. Count pending and accepted starts for this
    // parent's exact provider/model, regardless of candidate alias or effort.
    let count = 0;
    for (const slot of s.active.values()) {
      if (slot.modelId !== modelId) continue;
      count++;
      if (count >= l.maxActivePerModel) fail('MODEL_CAPACITY', 'This model has no available child slot');
    }
    const token = Object.freeze({}); s.active.set(token, { modelId, status: 'pending' });
    return { parentId: id, token, modelId };
  }
  accept(r, childId) {
    const slots = this.state(r.parentId).active, slot = slots.get(r.token);
    if (slot?.status !== 'pending') fail('RESERVATION_STATE', 'Invalid reservation');
    slots.set(r.token, { ...slot, status: 'active', childId });
  }
  reject(r) { this.state(r.parentId).active.delete(r.token); }
  unknown(r) { const s = this.state(r.parentId); s.paused = true; this.reject(r); }
  settle(id, childId) { const s = this.state(id); for (const [t,v] of s.active) if (v.childId === childId) s.active.delete(t); }
  pause(id) { this.state(id).paused = true; }
}
