import { createHash, randomUUID } from 'node:crypto';
import { normalizeModelTarget, normalizePolicy, isConfigId, isLevel, MAX_LEVELS } from './config.js';
import { authorized, selectRoute, validateModel } from './policy.js';
import { decisionSnapshot, isPersistedTerminal } from './lifecycle.js';
import { ReservationLedger } from './ledger.js';
import { fail, assertActive, parentId } from './errors.js';
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const text = (v,n,max) => { if (typeof v !== 'string' || !v.trim() || v.length > max) fail('INVALID_REQUEST', n + ' must be non-empty bounded text'); return v; };
export function callKey(parent, exec) {
  return JSON.stringify([parentId(parent), text(exec.callId,'callId',500)]);
}
export function normalizeRequest(raw) {
  if (!raw || Object.getPrototypeOf(raw) !== Object.prototype) fail('INVALID_REQUEST','Request must be a plain JSON object');
  if (Object.hasOwn(raw,'cwd')) fail('INVALID_REQUEST','DSH delegation does not support cwd; the host owns the child working directory');
  const allowed = new Set(['prompt','description','target','policy_revision','role_id','level']);
  for (const k of Reflect.ownKeys(raw)) if (!allowed.has(k) || !Object.hasOwn(Object.getOwnPropertyDescriptor(raw,k),'value')) fail('INVALID_REQUEST','Unknown or unsafe request field');
  const r = { prompt: text(raw.prompt,'prompt',100000), description: text(raw.description,'description',200) };
  if (Object.hasOwn(raw,'target')) {
    try { r.target = normalizeModelTarget(raw.target); }
    catch { fail('INVALID_REQUEST', 'Target requires exactly provider, model and an explicit effort or null'); }
  }
  if (raw.policy_revision !== undefined) r.policy_revision = text(raw.policy_revision,'policy_revision',128);
  if (Object.hasOwn(raw,'role_id') || Object.hasOwn(raw,'level')) {
    if (r.target || !isConfigId(raw.role_id) || !isLevel(raw.level) || !r.policy_revision) {
      fail('INVALID_REQUEST', `Use role_id with an integer level (1–${MAX_LEVELS}) and policy_revision, without another selector`);
    }
    r.role_id = raw.role_id;
    r.level = raw.level;
  }
  return Object.freeze(r);
}
/** No method in this class writes any Agent model/options or deployment defaults. */
export class SubagentRouter {
  #byChild = new Map(); #ended = new Map(); #reconcileAttempts = new Set(); #starting = new Map(); #closed = false;
  constructor({ config, resolveModel, readAuthorization, readChildRoute, validateOptions=()=>{}, preflight, invokeNative, journal, now = Date.now, estimateContext = r => Buffer.byteLength(r.prompt,'utf8') + 8192 }) {
    this.config = normalizePolicy(config); this.revision = digest(this.config);
    Object.assign(this, { resolveModel, readAuthorization, readChildRoute, validateOptions, preflight, invokeNative, journal, now, estimateContext });
    this.ledger = new ReservationLedger(this.config.limits);
    this.recovered = this.ledger.recover(journal.load());
  }
  get pending() { return !!(this.#starting.size || this.#byChild.size || this.recovered.size); }
  assertParent(parent, signal) {
    parentId(parent); assertActive(signal);
    if (this.#closed || !this.config.enabled) fail('ROUTER_DISABLED','Child router is disabled');
    if (parent.session.header?.origin === 'subagent' || parent.session.header?.parentSession !== undefined) fail('ROOT_ONLY','Explicit routed_subagent is root-only');
  }
  async plan(parent, request, signal) {
    this.assertParent(parent,signal);
    // Pool decisions depend on the listed terms, even if the same triple still exists.
    if (this.config.pool && !request.policy_revision) fail('INVALID_REQUEST','Pool selection requires the current policy_revision');
    // Ordinals are local to the listed policy. Never resolve a stale level after a reorder or preset switch.
    if ((request.policy_revision || request.role_id !== undefined) && request.policy_revision !== this.revision) fail('STALE_POLICY','Read delegation_routes again');
    const route = selectRoute(this.config, request.target, request.role_id, request.level);
    if (!authorized(route, this.authorization(parent))) fail('NO_ROUTE', 'Selected model is not authorized');
    const info = await this.prepareBounded(async combined => {
      try { return await this.resolveModel(route.provider, route.model, combined); }
      catch (error) { if (combined.aborted) throw error; fail('NO_ROUTE', 'Selected model metadata is unavailable'); }
    }, signal);
    this.assertParent(parent,signal);
    validateModel(route, info, this.estimateContext(request,parent));
    const options = Object.freeze({ provider:route.provider, model:route.model, ...(route.effort === null ? {} : {reasoningEffort:route.effort}) });
    const plan = Object.freeze({ request, route, options });
    this.validateSelected(parent,plan);
    await this.prepareBounded(s => this.preflight(options,s),signal);
    this.assertParent(parent,signal);
    // Parent identity and authorization are checked after every asynchronous preparation stage.
    this.validateSelected(parent,plan);
    return plan;
  }
  async start(parent, input, exec) {
    const plan = await this.plan(parent,input,exec.signal);
    const { request, route, options } = plan;
    const args = { prompt:request.prompt,description:request.description,provider:options.provider,model:options.model,
      ...(options.reasoningEffort === undefined ? {} : {reasoning_effort:options.reasoningEffort}) };
    const pid = parentId(parent), decisionId = randomUUID();
    const modelId = JSON.stringify([route.provider,route.model]);
    const mapping = route.reason === 'role-level' ? { roleId:route.roleId, level:route.level } : {};
    const base = { decisionId,parentId:pid,policyRevision:this.revision,modelId,candidateId:route.candidateId,provider:route.provider,model:route.model,effort:route.effort,kind:'subagent',...mapping };
    const record = (status,extra={}) => this.journal.append({...base,status,time:this.now(),...extra});
    const assertCurrent = () => { this.assertParent(parent,exec.signal); this.validateSelected(parent,plan); };
    let reservation, phase = 'intent', childId;
    try {
      assertCurrent();
      reservation = this.ledger.reserve(pid,modelId);
      record('intent');
      this.#starting.set(pid,(this.#starting.get(pid) ?? 0)+1);
      phase = 'reserved';
      // Recheck after durable intent and again inside the native dispatch boundary.
      assertCurrent();
      phase = 'invoked';
      const result = await this.invokeNative(args,exec,assertCurrent);
      if (result?.kind !== 'activation') fail('START_UNKNOWN','Native adapter did not return an activation');
      const id = result.childId;
      if (typeof id !== 'string' || !id.trim() || id.length > 500 || id === pid) fail('START_UNKNOWN','Native activation has no verified child Session identity');
      childId = id;
      this.ledger.accept(reservation,childId);
      const key = pid+'\0'+childId;
      this.#byChild.set(key,base);
      record('accepted',{childId});
      phase = 'accepted';
      const ended = this.#ended.get(key);
      if (ended) { this.#ended.delete(key); this.settle(pid,childId,ended); }
      return { ...result, decisionId, candidateId:route.candidateId, selected:{provider:options.provider,model:options.model,effort:options.reasoningEffort ?? null}, routingReason:route.reason, ...mapping };
    } catch (error) {
      if (error && typeof error === 'object') Reflect.set(error,'decisionId',decisionId);
      if (!reservation || phase === 'accepted') throw error;
      if (phase === 'intent') {
        // An intent write failed ambiguously. Never try to append a second record.
        this.ledger.unknown(reservation); this.recovered.add(decisionId);
      } else if (phase === 'reserved' || (!childId && error?.definitelyNotStarted === true)) {
        this.ledger.reject(reservation);
        try { record('rejected',{code:error?.code ?? 'REJECTED'}); }
        catch { this.ledger.pause(pid); this.recovered.add(decisionId); }
      } else {
        this.ledger.unknown(reservation); this.recovered.add(decisionId);
        if (childId) this.#byChild.delete(pid+'\0'+childId);
        try { record('unknown',{code:error?.code ?? 'START_FAILED',...(childId ? {childId} : {})}); } catch {}
      }
      throw error;
    } finally {
      if (phase !== 'intent') {
        const n = this.#starting.get(pid) - 1;
        if (n > 0) this.#starting.set(pid,n);
        else { this.#starting.delete(pid); for (const k of this.#ended.keys()) if (k.startsWith(pid+'\0')) this.#ended.delete(k); }
      }
    }
  }
  authorization(parent) {
    const routes=this.readAuthorization(parent);
    if (!Array.isArray(routes)) fail('AUTHORIZATION_UNAVAILABLE','Session policy cannot be read');
    return routes;
  }
  async prepareBounded(operation,signal) {
    assertActive(signal);
    const controller=new AbortController(), combined=signal ? AbortSignal.any([signal,controller.signal]) : controller.signal;
    let timer,onAbort;
    const stopped=new Promise((_,reject)=>{
      onAbort=()=>reject(Object.assign(new Error(signal?.aborted ? 'Preparation cancelled' : 'Preparation timed out'),{code:signal?.aborted ? 'CANCELLED' : 'METADATA_TIMEOUT'}));
      combined.addEventListener('abort',onAbort,{once:true});
      timer=setTimeout(()=>controller.abort(),this.config.limits.metadataTimeoutMs);
    });
    try { return await Promise.race([Promise.resolve().then(()=>operation(combined)),stopped]); }
    finally { clearTimeout(timer); combined.removeEventListener('abort',onAbort); }
  }
  validateSelected(parent,plan) {
    this.validateOptions(parent,plan.route);
    if (!authorized(plan.route, this.authorization(parent))) fail('STALE_AUTHORIZATION','Selected model is no longer authorized');
  }
  decisions(parent,options={}) {
    return decisionSnapshot(parent,this.journal.load(),{...options,readChildRoute:this.readChildRoute,recovered:this.recovered});
  }
  settle(pid,childId,evidence={source:'subagent/end'}) {
    const key=pid+'\0'+childId, base=this.#byChild.get(key);
    if (!base) { if(this.#starting.has(pid)) this.#ended.set(key,evidence); return; }
    try { this.journal.append({...base,status:'settled',childId,time:this.now(),settlement:evidence}); }
    catch (error) {
      this.ledger.pause(pid); this.recovered.add(base.decisionId);
      // An append/fsync failure can be ambiguous; duplicate end must not retry it.
      this.#byChild.delete(key); throw error;
    }
    this.ledger.settle(pid,childId); this.#byChild.delete(key);
  }
  /** Only the host integration supplies this evidence after a fresh durable ownership check. */
  reconcileTerminal(pid,childId,evidence,expectedErrorCode) {
    if(this.#closed)fail('ROUTER_DISABLED','Router has been disposed');
    if(!isPersistedTerminal(evidence) || evidence.errorCode!==expectedErrorCode || evidence.parentId!==pid || evidence.childId!==childId) fail('RECONCILIATION_EVIDENCE','Authoritative owned terminal evidence matching the requested outcome is required');
    if(this.#starting.size || this.#byChild.size)fail('RECOVERY_BUSY','Wait for currently tracked starts and children to settle before reconciling recovered history');
    const records=this.journal.load(),latest=new Map(records.map(record=>[record.decisionId,record]));
    const matches=[...latest.values()].filter(record=>record.parentId===pid && record.childId===childId);
    if(matches.length!==1)fail('RECONCILIATION_SCOPE','Exactly one existing accepted decision for this child is required');
    const record=matches[0];
    if(record.status==='settled')return {childId,decisionId:record.decisionId,status:'settled',alreadySettled:true};
    if(record.status!=='accepted')fail('RECOVERY_REQUIRED','Unknown outcomes and intent-only decisions cannot be reconciled as accepted children');
    if(this.#reconcileAttempts.has(record.decisionId))fail('RECOVERY_REQUIRED','Previous reconciliation write was ambiguous; inspect the durable journal before reload');
    const settlement={source:evidence.source,startSeq:evidence.startSeq,endSeq:evidence.endSeq,reason:evidence.reason,
      ...(evidence.reason==='error'?{errorCode:evidence.errorCode}:{})};
    const terminal={...record,status:'settled',time:this.now(),settlement};
    const rebuilt=new ReservationLedger(this.config.limits);
    const recovered=rebuilt.recover([...records,terminal]);
    this.#reconcileAttempts.add(record.decisionId);
    try {this.journal.append(terminal);}catch(error){this.ledger.pause(pid);this.recovered.add(record.decisionId);throw error;}
    this.recovered=recovered;
    this.ledger=rebuilt;
    return {childId,decisionId:record.decisionId,status:'settled',reconciled:true,settlement};
  }
  close() { this.#closed=true; }
}
