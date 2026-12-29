import { randomUUID } from 'node:crypto';

// DSH 0.4.1 has no public accessor for the selected program registry. Keep
// the optional internal lookup here; a scoped registration alone is NOT a grant.
function programBinding(tools, name, agent, step) {
  try {
    const program = tools.get('run_code', agent);
    if (program?.name !== 'run_code' || (step && !step.declares(program))) return;
    const root = tools.selectBaseRoot?.(agent);
    if (typeof root?.bindings !== 'function' || typeof root.declaredBy !== 'function') return;
    const entry = root.get('run_code', agent);
    if (entry?.name !== 'run_code') return;
    // Execution-host wrappers retain their root definition through origin.
    const seen = new Set();
    for (let tool = program; tool !== entry; tool = tool.origin) {
      if (!tool || seen.has(tool)) return;
      seen.add(tool);
    }
    const binding = tools.getRegistration?.(name, agent);
    if (binding?.name !== name || !root.bindings(agent).includes(binding)) return;
    if (step && (!root.declaredBy(step) || !root.bindings(agent, step).includes(binding))) return;
    return binding;
  } catch { return undefined; } // Unknown host, ambiguous binding or unloaded root.
}

// Publication is not execution: never synthesize a step to discover a tool.
export function offered(tools, name, agent) {
  if (agent) return tools.get(name, agent) ?? programBinding(tools, name, agent);
}

export function admitted(tools, name, agent, step) {
  if (!agent || step?.agent !== agent || typeof step.declares !== 'function') return undefined;
  const entry = tools.get(name, agent);
  if (entry === undefined) return programBinding(tools, name, agent, step);
  return entry?.name === name && step.declares(entry) ? entry : undefined;
}

export function nativeSource(tools, registry) {
  const get = (name, agent, step) => {
    const native = admitted(tools, name, agent, step);
    if (!native || !registry) return native;
    // The pipeline asks again at the actual body boundary, after around-hooks.
    const wrapper = admitted(tools, 'routed_' + name, agent, step);
    return wrapper && wrapper === registry.get(wrapper.name,agent) ? native : undefined;
  };
  return {get, reject: exec => get(exec.name,exec.agent,exec.toolStep) ? undefined : new Error('Native tool not admitted in this step')};
}

function supportsRoute(entry) {
  const params = entry?.parameters?.properties;
  return ['name', 'provider', 'model', 'reasoning_effort'].every(key => params?.[key]?.type === 'string');
}

export function creationAvailable(entry) {
  if (!supportsRoute(entry)) return false;
  try { assertActivationOutput(entry); return true; } catch { return false; }
}

function rejectBeforeStart(code, message) {
  throw Object.assign(new Error(message), { code, definitelyNotStarted: true });
}

// Native schemas are normalized by defineTool; required is a JSON-schema array.
function assertActivationOutput(native) {
  const schema = native?.output?.schema;
  const kind = schema?.properties?.kind;
  const exactActivation = kind?.const === 'activation' ||
    (Array.isArray(kind?.enum) && kind.enum.length === 1 && kind.enum[0] === 'activation');
  const required = schema?.required;
  if (schema?.type !== 'object' || schema.oneOf || schema.anyOf || schema.allOf ||
      !Array.isArray(required) || !required.includes('kind') || !required.includes('name') ||
      kind?.type !== 'string' || !exactActivation || schema.properties?.name?.type !== 'string') {
    rejectBeforeStart('NATIVE_OUTPUT_CONTRACT_UNSUPPORTED', 'Native subagent must declare an activation with a required model-facing name');
  }
}
const identity = value => typeof value === 'string' && !!value.trim() && value.length <= 500;
const agentName = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(value) && value !== 'lead';
function unknown(message) { throw Object.assign(new Error(message), {code:'START_UNKNOWN'}); }
async function childCatalog(ctx, exec) {
  let source;
  try {
    source = await ctx.sessionQuery.observeSession(exec.agent.id, {signal:exec.signal});
    if (source.header?.id !== exec.agent.id) unknown('Parent catalog Session identity mismatch');
    const snapshot=source.projections, meta=snapshot?.meta?.subagentCatalog;
    if (meta?.registered!==true || meta.error!==false || meta.seq===undefined || meta.seq!==snapshot.asOfSeq) unknown('Parent catalog is stale, stopped or unregistered');
    const entries = snapshot.values?.subagentCatalog;
    if (!Array.isArray(entries)) unknown('Host subagentCatalog projection is unavailable');
    // Detach rows before releasing the host observation lease.
    return entries.map(({id,name}) => ({id,name}));
  } finally { source?.[Symbol.dispose]?.(); }
}
async function activationIdentity(ctx, exec, value, previous, requestedName) {
  if (value?.kind !== 'activation') unknown('Native tool did not return an activation');
  const name = value.name;
  if (!agentName(name) || name !== requestedName) unknown('Native receipt does not match the requested direct child name');
  const matches = (await childCatalog(ctx, exec)).filter(entry => entry.name === name);
  if (matches.length !== 1 || !identity(matches[0].id) || previous.some(entry => entry.id === matches[0].id || entry.name === name)) unknown('Native name does not identify exactly one newly cataloged child');
  const childId = matches[0].id;
  if (childId === exec.agent.id) unknown('Native child identity aliases the parent');
  let child;
  try {
    child = await ctx.sessionQuery.observeSession(childId, {signal:exec.signal,projectionMode:'none'});
    const header = child.header;
    if (header?.id !== childId || header.origin !== 'subagent' || header.parentSession !== exec.agent.id) unknown('Native activation Session does not belong to this parent');
  } finally { child?.[Symbol.dispose]?.(); }
  // Preserve the model-facing receipt, but expose the independently verified Session
  // identity separately. Never use a display name as a durable Session id.
  return {kind:'activation', name, childId};
}

/** Same admitted definitions and staged pipeline as native/PTC; never calls execute directly. */
export function createNativeInvoker(ctx, pipeline, logNested = async () => {}) {
  return async (args, exec, beforeDispatch) => {
    const toolName = 'subagent';
    if (!exec.agent || typeof exec.token!=='symbol' || exec.toolStep?.agent!==exec.agent || !exec.signal || !exec.callId) rejectBeforeStart('HOST_EXECUTION_REQUIRED', 'A prepared parent tool execution is required');
    if (Object.hasOwn(args,'cwd')) rejectBeforeStart('INVALID_REQUEST','Delegation cwd is unsupported');
    let native;
    try { native=admitted(ctx.tools,toolName,exec.agent,exec.toolStep); }
    catch { rejectBeforeStart('NATIVE_TOOL_UNAVAILABLE','Cannot resolve the current root tool registry'); }
    if (!native) rejectBeforeStart('NATIVE_TOOL_UNAVAILABLE', 'Native ' + toolName + ' is not admitted; do not bypass Team or scope restrictions');
    const params = native.parameters?.properties;
    if (params?.name?.type !== 'string' && params?.provider) rejectBeforeStart('NATIVE_IDENTITY_UNAVAILABLE', 'Native tool must admit an exact requested child name');
    if (!supportsRoute(native)) {
      rejectBeforeStart('NATIVE_MODEL_SELECTION_DISABLED', 'Native subagent does not expose explicit child routing');
    }
    assertActivationOutput(native);
    if (typeof ctx.sessionQuery?.observeSession !== 'function') rejectBeforeStart('NATIVE_IDENTITY_UNAVAILABLE', 'Host Session observation is required to audit a native child');
    const requestedName = 'router-' + randomUUID().replaceAll('-', '').slice(0,24);
    let previous;
    try { previous = await childCatalog(ctx, exec); }
    catch { rejectBeforeStart('NATIVE_IDENTITY_UNAVAILABLE', 'Host parent subagentCatalog cannot be read before dispatch'); }
    const input = {
      callId: String(exec.callId) + ':router', rootCallId: exec.rootCallId ?? exec.callId,
      name: toolName, arguments: {...args,name:requestedName}, agent: exec.agent, toolStep: exec.toolStep,
      parent: {token:exec.token,host:exec.host}, signal: exec.signal
    };
    let dispatched = false;
    let result, admissionError;
    try {
      const prepared = await pipeline.prepare(input);
      let outcome = prepared;
      if (prepared.kind === 'dispatch') {
        try {
          const current = admitted(ctx.tools,toolName,exec.agent,exec.toolStep);
          if (current !== native || prepared.exec.definition!==native || !supportsRoute(current)) rejectBeforeStart('NATIVE_TOOL_CHANGED', 'Native subagent definition changed during preparation; no child was created');
          assertActivationOutput(current);
          if (prepared.exec.arguments?.name !== requestedName) rejectBeforeStart('NATIVE_TOOL_CHANGED', 'Native preparation changed the bound child name');
          for (const key of ['provider','model','reasoning_effort']) {
            if (prepared.exec.arguments?.[key] !== args[key]) rejectBeforeStart('NATIVE_ROUTE_CHANGED','Native preparation changed the selected child route');
          }
          const checked = beforeDispatch?.(prepared.exec);
          if (checked && typeof checked.then === 'function') {
            void Promise.resolve(checked).catch(() => {});
            throw Object.assign(new Error('Routing admission hook must be synchronous'), { code: 'INVALID_ADMISSION_HOOK' });
          }
        }
        catch (error) {
          admissionError = error instanceof Error ? error : new Error('Routing admission failed before dispatch');
          outcome = { kind: 'post-result', exec: prepared.exec, result: { isError: true,
            error: { message: admissionError.message }, content: [{ type: 'text', text: admissionError.message }] } };
        }
        if (!admissionError) { dispatched = true; outcome = await pipeline.dispatch(prepared.exec); }
      }
      result = await pipeline.complete(prepared.exec, outcome);
    } catch (error) {
      const failure = admissionError ?? error;
      if (admissionError) failure.completionFailed = true;
      if (!dispatched && failure && typeof failure === 'object') failure.definitelyNotStarted = true;
      throw failure;
    }
    try {
      for (const context of result.additionalContexts ?? []) exec.deferContext(context);
      if (result.concludesTurn) exec.concludeTurn();
      await logNested(exec, input, result);
    } catch (error) {
      const failure = admissionError ?? error;
      if (admissionError) failure.postProcessingFailed = true;
      if (!dispatched && failure && typeof failure === 'object') failure.definitelyNotStarted = true;
      throw failure;
    }
    if (admissionError) { admissionError.definitelyNotStarted = true; throw admissionError; }
    if (!dispatched && !result.isError) rejectBeforeStart('NATIVE_DELEGATION_FAILED','Native policy returned without dispatch; no creation receipt can be accepted');
    if (result.isError) {
      const error = Object.assign(new Error(result.error?.message ?? 'Native delegation rejected'), { code: 'NATIVE_DELEGATION_FAILED' });
      // Only pre-dispatch denial proves no child could have been published.
      if (!dispatched) error.definitelyNotStarted = true;
      throw error;
    }
    return activationIdentity(ctx, exec, result.value, previous, requestedName);
  };
}
