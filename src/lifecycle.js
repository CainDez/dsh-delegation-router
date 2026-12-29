import { fail, parentId } from './errors.js';

export function assertDecisionParent(parent) {
  const id = parentId(parent);
  if (parent.session.header?.origin === 'subagent' || parent.session.header?.parentSession !== undefined) fail('ROOT_ONLY','Routing evidence is root-only');
  return id;
}
const own = (value,key) => {
  if (!value || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value,key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
};
const identity = value => typeof value === 'string' && value.length > 0 && value.length <= 500;
/** Whitelist actual request identity; never fall back to Agent options or selected candidates. */
export function routeEvidence(value) {
  const provider=own(value,'provider'), model=own(value,'model');
  if (typeof provider !== 'string' || !provider || provider.length>200 || typeof model !== 'string' || !model || model.length>200) return null;
  const effort=own(value,'effort') ?? own(value,'reasoningEffort');
  return Object.freeze({provider,model,effort:typeof effort==='string' && effort.length<=200 ? effort : null});
}
function childHeader(header,childId,pid) {
  if (!header || header.id!==childId || header.origin!=='subagent' || !identity(header.parentSession) || (pid!==undefined && header.parentSession!==pid)) fail('CHILD_SCOPE','Child Session does not belong to this parent');
  return header.parentSession;
}
// Only a bounded identifier may cross the observation boundary, never failure text or metadata.
export const isTerminalErrorCode = code => typeof code==='string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code);
export function isPersistedTerminal(value) {
  if (value?.source!=='persisted-turn-end' || !Number.isSafeInteger(value.startSeq) || value.startSeq<0 ||
      !Number.isSafeInteger(value.endSeq) || value.endSeq<=value.startSeq) return false;
  return value.reason==='completed' ? value.errorCode===undefined : value.reason==='error' && isTerminalErrorCode(value.errorCode);
}
/** Use the host's live-or-persisted observation lease; never load/resume a child Agent. */
export function createChildReaders({observeSession}) {
  async function withChild(childId,pid,signal,read) {
    if (!identity(childId)) fail('CHILD_SCOPE','A bounded child Session identity is required');
    if (typeof observeSession!=='function') fail('CHILD_EVIDENCE_UNAVAILABLE','Host Session observation is unavailable');
    let source;
    try {
      source=await observeSession(childId,{...(signal?{signal}:{}),projectionMode:'none'});
      signal?.throwIfAborted();
      childHeader(source.header,childId,pid);
      return read(source);
    } finally { source?.[Symbol.dispose]?.(); }
  }
  const readChildRoute=async (parent,childId,signal) => withChild(childId,assertDecisionParent(parent),signal,source=>{
    if (!Number.isSafeInteger(source.inheritedEventCount) || source.inheritedEventCount<0 || source.inheritedEventCount>source.events.length) fail('CHILD_EVIDENCE_UNAVAILABLE','Unknown child history boundary');
    const events=source.events.slice(source.inheritedEventCount);
    // Initial child-owned request, not a later resumed request or an inherited parent request.
    const request=events.find(event=>event.type==='request/header');
    return routeEvidence(request?.data?.header?.config);
  });
  const readChildOwner=async childId=>withChild(childId,undefined,undefined,source=>source.header.parentSession);
  const readCompletion=async (parent,childId,signal,expectedErrorCode)=>withChild(childId,assertDecisionParent(parent),signal,source=>{
    // Cold reads can synthesize interrupted closers. Never trust those or fall back to a previous turn.
    const {events,inheritedEventCount}=source;
    if (source.source!=='prepared' || !Array.isArray(events) || source.persistedEventCount!==events.length ||
        !Number.isSafeInteger(inheritedEventCount) || inheritedEventCount<0 || inheritedEventCount>=events.length) fail('CHILD_NOT_SETTLED','A complete persisted child log without synthetic repairs is required');
    const end=events.at(-1), start=events.slice(inheritedEventCount,-1).findLast(event=>event.type==='turn/start' || event.type==='turn/end');
    if (start?.type!=='turn/start' || end?.type!=='turn/end' || !Number.isSafeInteger(start.data?.turn) ||
        start.data.turn<0 || start.data.turn!==end.data?.turn) fail('CHILD_NOT_SETTLED','A closed final child-owned turn is required');
    const reason=end.data.reason;
    const evidence={source:'persisted-turn-end',childId,parentId:source.header.parentSession,startSeq:start.seq,endSeq:end.seq,
      reason:reason?.kind,...(reason?.kind==='error'?{errorCode:own(reason.error,'code')}:{})};
    if (!isPersistedTerminal(evidence) || evidence.errorCode!==expectedErrorCode) fail('CHILD_NOT_SETTLED',expectedErrorCode===undefined
      ? 'Persisted child does not end with an authoritative completed turn' : 'Persisted child does not end with the expected error');
    return Object.freeze(evidence);
  });
  return {readChildRoute,readChildOwner,readCompletion};
}
/** Host end dispatch is AFTER registry disposal. Capture start ownership, with durable fallback. */
export function createLifecycleHandlers({getAgent,getSession,readChildOwner,settle,onError=()=>{}}) {
  const owners=new Map();
  const report=(error,pid,childId)=>{try{onError(error,pid,childId);}catch{/* Never break host lifecycle dispatch. */}};
  function start(info) {
    const childId=own(info,'id'),runId=own(info,'runId');
    if (!identity(childId) || !identity(runId) || own(info,'local')!==true) return;
    try {
      const session=getAgent?.(childId)?.session ?? getSession?.(childId);
      if (!session) return;
      const pid=childHeader(session.header,childId);
      if (own(info,'parentSessionId')!==undefined && own(info,'parentSessionId')!==pid) return;
      if (owners.size>=10000 && !owners.has(childId)) fail('LIFECYCLE_CAPACITY','Too many unclosed host activations');
      owners.set(childId,{pid,runId});
    } catch(error) { report(error,undefined,childId); }
  }
  async function end(info) {
    const childId=own(info,'id'),runId=own(info,'runId'); let pid;
    if (!identity(childId) || !identity(runId) || own(info,'local')!==true) return;
    try {
      const captured=owners.get(childId);
      if (captured) {
        if (captured.runId!==runId) return; // A stale epoch must not consume a newer start.
        pid=captured.pid;
      } else {
        if (typeof readChildOwner!=='function') return;
        pid=await readChildOwner(childId);
      }
      if (own(info,'parentSessionId')!==undefined && own(info,'parentSessionId')!==pid) return;
      if (captured) owners.delete(childId);
      else if (owners.has(childId)) return; // A new activation appeared during the read.
      await settle(pid,childId,{source:'subagent/end',runId});
    } catch(error) { report(error,pid,childId); }
  }
  return {start,end,clear:()=>owners.clear()};
}
export function decisionLimit(limit=20) {
  if (!Number.isInteger(limit) || limit<1 || limit>100) fail('INVALID_REQUEST','Decision limit must be an integer from 1 to 100');
  return limit;
}
/** Projection only; does not acquire a journal lock or mutate a decision. */
export async function decisionSnapshot(parent,records,{limit=20,readChildRoute,recovered=new Set()}={}) {
  const pid=assertDecisionParent(parent); decisionLimit(limit);
  const latest=new Map(), accepted=new Set();
  for (const record of records) if (record.parentId===pid) {
    latest.set(record.decisionId,record);
    if (record.status==='accepted') accepted.add(record.decisionId);
  }
  const result=[];
  for (const record of [...latest.values()].slice(-limit).reverse()) {
    let observed=null;
    if (record.childId && readChildRoute) {
      try { observed=routeEvidence(await readChildRoute(parent,record.childId)); } catch { /* Missing evidence is not proof of execution. */ }
    }
    const unknown=record.status==='unknown' || recovered.has(record.decisionId);
    const status=unknown ? 'unknown' : record.status==='intent' ? 'selected' : record.status==='accepted' && observed ? 'observed' : record.status;
    const terminal=status==='settled' && isPersistedTerminal(record.settlement) ? record.settlement : null;
    const selected=routeEvidence(record);
    const firstRequestMatches=selected && observed
      ? selected.provider===observed.provider && selected.model===observed.model && selected.effort===observed.effort
      : null;
    result.push(Object.freeze({decisionId:record.decisionId,policyRevision:record.policyRevision,kind:record.kind,
      status,selected,accepted:accepted.has(record.decisionId),observed,firstRequestMatches,
      ...(record.entry ? {entry:record.entry,routingReason:record.routingReason} : {}),
      ...(record.roleId ? {roleId:record.roleId,level:record.level,routingReason:'role-level'} : {}),
      settled:!unknown && record.status==='settled',unknown,
      ...(terminal?{terminalReason:terminal.reason}:{}),
      ...(terminal?.reason==='error'?{errorCode:terminal.errorCode}:{}),
      ...(typeof record.candidateId==='string'?{candidateId:record.candidateId}:{}),
      ...(typeof record.childId==='string'?{childId:record.childId}:{}),
      ...(typeof record.time==='number' && Number.isFinite(record.time)?{time:record.time}:{})}));
  }
  return result;
}
