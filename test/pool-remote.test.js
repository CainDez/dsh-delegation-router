import test from 'node:test';
import assert from 'node:assert/strict';
import { invokePoolRemote, parsePoolRequest } from '../src/pool-remote.js';

const low = {provider:'private-provider', model:'private-model', effort:'low'};
const high = {...low, effort:'high'};
const disabled = {...low, model:'disabled'};
const generator = {...low, model:'private-generator'};
const base = {activeConfigId:'work', revision:7};
const draft = {action:'draft', targets:[low, high]};
const ai = {...draft, generator, language:'en'};
const hasCode = code => error => error.code === 'delegation-router/pool' && error.data.code === code;
class RpcError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data; }
}

function harness() {
  const counters = {providers:0, lists:0, resolved:[], prepared:0, streamed:0, stores:0, recordReads:0, managed:[], settings:0, liveReads:0};
  const ui = {schemaVersion:8, activeConfigId:'work', enabled:true, configs:[
    {id:'work',name:'Work',pool:{preference:'balanced',experience:true,targets:[{...low,note:'PRIVATE',cost:'low'},high,{...disabled,enabled:false},generator]}},
    {id:'old',name:'Other',pool:{preference:'balanced',targets:[low]}}
  ],capabilities:[{provider:low.provider,model:low.model,description:'PRIVATE',generated:'PRIVATE'}]};
  const form = {ns:'router', revision:7, applies:'live', value:{ui},user:{ui}};
  const state = {principal:'owner', live:ui, listed:[low.model,generator.model], allowed:[{provider:generator.provider,model:generator.model}], records:[]};
  const services = {
    settings:{describe({redactSecrets}) { assert.ok(redactSecrets); counters.settings++; return [form]; },mutate:() => assert.fail('No settings mutation permitted')},
    subagentModelSelection:{allowedRoutes:() => state.allowed}
  };
  const llm = {
    listProviders:() => { counters.providers++; return [{id:low.provider}]; },
    async listModels() { counters.lists++; return state.listed.map(id => ({id})); },
    async resolveModelInfo(provider, id) {
      counters.resolved.push(id);
      await state.onResolve?.();
      return {provider,id,inputModalities:['text'],context:{contextWindow:64000},reasoning:{efforts:[{id:'low'},{id:'high'}]},apiKey:'PRIVATE'};
    },
    async prepareCall(config, signal, configure) {
      counters.prepared++; assert.equal(config.model,generator.model); assert.equal(config.reasoningEffort,generator.effort);
      configure({}, {provider:generator.provider,id:generator.model,reasoning:{efforts:[{id:'low'}]}});
      await state.onPrepare?.();
      return {config, stream:async function* (options) {
        counters.streamed++;
        assert.doesNotMatch(JSON.stringify(options.messages),/PRIVATE|private-/);
        assert.ok(!signal.aborted);
        yield {type:'block-end',index:0,block:{type:'text',text:'[["m1","extract"]]'}};
        yield {type:'finish',reason:{kind:'stop'}};
        state.onFinish?.();
      }};
    }
  };
  const store = {ownerRecords:scope => { counters.recordReads++; state.scope = scope; return state.records; }, manage:input => counters.managed.push(input)};
  const host = {ctx:{get invocation(){ return {peer:{principal:{kind:state.principal}}}; }, get:name => services[name],llm},
    catalogRemoteError:RpcError,catalogRequests:new Set(),settingsNamespace:() => 'router',readConfigSource:() => { counters.liveReads++; return {ui:state.live}; },
    manager:{status:() => ({enabled:true})}, poolTools:{store:() => { counters.stores++; return store; }, manage:(target,args) => target.manage(args)}};
  const run = (args, signal) => invokePoolRemote(host, {...base,...args}, signal);
  return {state,counters,host,form,ui,run,services};
}

test('pool wire codec rejects caller-supplied scopes, patches, duplicates, malformed values and accessors', () => {
  for (const args of [{action:'clear',project:'override'}, {action:'clear',id:'all'}, {action:'apply'}, {action:'correct',id:'a',outcome:'environment'},
    {action:'summary',suggestions:[]},{action:'draft',targets:[low,low]}, {...draft,targets:[{...low,cost:'low'}]},
    {...draft,targets:[]},{...draft,language:'xx'},{...draft,generator:{...generator,effort:'default'}},{...draft,revision:-1}]) {
    assert.throws(() => parsePoolRequest({...base,...args}));
  }
  let reads = 0;
  assert.throws(() => parsePoolRequest({...base, get action() {reads++; return 'clear';}}));
  assert.equal(reads,0);
});

test('only owner requests on the exact effective revision can view or change local history', async () => {
  const {run,state,counters,host} = harness();
  for (const principal of [undefined,'guest','workspace']) {
    state.principal=principal;
    for (const action of ['summary','clear','draft']) await assert.rejects(run({...ai,action}),{code:'gateway/forbidden'});
  }
  assert.equal(counters.settings,0);state.principal='owner';
  for (const args of [{revision:6},{activeConfigId:'old'}]) await assert.rejects(run({action:'clear',...args}),hasCode('POOL_STALE'));
  const signal = AbortSignal.abort(); await assert.rejects(run({action:'clear'},signal),hasCode('ABORTED'));
  assert.equal(counters.lists,0);assert.equal(counters.stores,0);assert.equal(counters.recordReads,0);
  assert.deepEqual(counters.managed,[]);assert.equal(host.catalogRequests.size,0);
  await run({action:'correct',id:'id-1',outcome:'partial'});
  assert.deepEqual(counters.managed,[{action:'correct',id:'id-1',outcome:'partial',retentionDays:90,targets:[low,high,disabled,generator]}]);
});

test('each configuration layer mismatch rejects summary, writes and draft before touching storage or model metadata', async () => {
  for (const layer of ['live','user']) {
    const {run,state,form,counters,host,ui} = harness();
    const mismatch = {...ui, enabled:false};
    if (layer === 'live') state.live = mismatch;
    else form.user = {ui:mismatch};
    for (const args of [{action:'summary'}, {action:'clear'}, {action:'remove',id:'id-1'},
      {action:'disable',id:'id-1'}, {action:'correct',id:'id-1',outcome:'partial'}, ai]) {
      await assert.rejects(run(args), error => hasCode('POOL_LAYER_MISMATCH')(error) &&
        !/PRIVATE|private-/.test(error.message + JSON.stringify(error)), `${layer}: ${args.action}`);
    }
    assert.equal(counters.stores,0);assert.equal(counters.recordReads,0);assert.deepEqual(counters.managed,[]);
    assert.equal(counters.lists,0);assert.deepEqual(counters.resolved,[]);assert.equal(counters.prepared,0);
    assert.equal(host.catalogRequests.size,0);
  }
});

test('unavailable settings entry rejects history, writes and drafts safely before touching config, storage or models', async t => {
  const cases = {
    'missing namespace': ({host}) => { host.settingsNamespace = () => undefined; },
    'missing service': ({services}) => { delete services.settings; },
    'missing describe method': ({services}) => { delete services.settings.describe; },
    'unmatched namespace': ({form}) => { form.ns = 'private-other-settings'; },
    'non-live form': ({form}) => { form.applies = 'restart'; },
    'describe failure': ({services}) => { services.settings.describe = () => { throw Error('PRIVATE settings failure'); }; },
    'invalid describe result': ({services}) => { services.settings.describe = () => undefined; },
  };
  for (const [name, breakEntry] of Object.entries(cases)) await t.test(name, async () => {
    const fixture = harness();
    const {run,counters,host} = fixture;
    breakEntry(fixture);
    for (const args of [{action:'summary'}, {action:'clear'}, {action:'remove',id:'id-1'},
      {action:'disable',id:'id-1'}, {action:'correct',id:'id-1',outcome:'partial'}, draft, ai]) {
      await assert.rejects(run(args), error => {
        assert.deepEqual(error.data, {code:'POOL_SETTINGS_UNAVAILABLE'});
        assert.doesNotMatch(error.message + JSON.stringify(error), /PRIVATE|private-/);
        return error.code === 'delegation-router/pool';
      }, args.action);
    }
    const {settings, ...downstream} = counters;
    assert.deepEqual(downstream, {providers:0, lists:0, resolved:[], prepared:0, streamed:0, stores:0, recordReads:0, managed:[], liveReads:0});
    assert.equal(host.catalogRequests.size, 0); assert.ok(!host.poolTools.generating);
  });
});

test('owner-only suggestions are read-only, separate by effort, exclude non-evidence, and degrade safely', async () => {
  const {run,ui,state,counters,host} = harness(), original=structuredClone(ui);
  state.records = [low,low,high,disabled].map(row => ({...row,outcome:'partial'}));
  state.records.push({...low,outcome:'insufficient',disabled:true},{...low,outcome:'environment'},{...low,outcome:'unknown'});
  const result = await run({action:'summary'});
  assert.deepEqual(result.suggestions,[{kind:'cost',...high},{kind:'missing',...generator},{kind:'cost',...generator}]);
  state.records.push({...low,outcome:'insufficient'});
  assert.deepEqual((await run({action:'summary'})).suggestions.filter(item => item.kind==='review'),[{kind:'review',...low,count:3}]);
  host.poolTools.store = () => { throw Error('PRIVATE'); };
  const offline = await run({action:'summary'});
  assert.equal(offline.experienceUnavailable,true); assert.deepEqual(offline.records,[]);
  assert.deepEqual(offline.suggestions,result.suggestions);
  await assert.rejects(run({action:'clear'}),hasCode('POOL_UNAVAILABLE'));
  assert.deepEqual(ui,original);assert.deepEqual(counters.managed,[]);assert.equal(counters.lists,0);
});

test('metadata-only mode does not authorize inference; explicit generator is charged at most once with no private inputs', async () => {
  const {state,run,counters,ui,host} = harness(), original=structuredClone(ui);
  state.allowed=undefined;
  const offline = await run(draft);
  assert.equal(offline.drafts.length,1);assert.match(offline.drafts[0].generated,/64000/);
  assert.deepEqual(counters.resolved,[low.model]);assert.equal(counters.prepared,0);
  await assert.rejects(run(ai),hasCode('DRAFT_AUTHORIZATION'));
  state.allowed=[{provider:generator.provider,model:generator.model}];
  const result = await run(ai);
  assert.match(result.drafts[0].generated,/untested/);assert.equal(counters.prepared,1);assert.equal(counters.streamed,1);
  assert.deepEqual(ui,original);assert.equal(host.catalogRequests.size,0);
});

test('unlisted/disabled targets and revoked generator authority cannot reach a stream, even after preparation', async () => {
  for (const missing of [generator.model,low.model]) {
    const {state,run,counters} = harness();
    state.listed=state.listed.filter(name => name!==missing);
    await assert.rejects(run(ai),hasCode('DRAFT_METADATA'));
    assert.ok(!counters.resolved.includes(missing));assert.equal(counters.prepared,0);
  }
  const {state,run,counters,form} = harness();
  await assert.rejects(run({...ai,targets:[disabled]}),hasCode('POOL_STALE'));
  await assert.rejects(run({...ai,generator:disabled}),hasCode('DRAFT_AUTHORIZATION'));
  for (const constraint of [{effort:'high'}, {efforts:['high']}, {efforts:[]}, {efforts:['default']}]) {
    state.allowed=[{provider:generator.provider,model:generator.model,...constraint}];
    await assert.rejects(run(ai),hasCode('DRAFT_AUTHORIZATION'));
  }
  assert.equal(counters.lists,0);
  state.allowed=[{provider:generator.provider,model:generator.model,efforts:['low']}];
  state.onPrepare = () => {state.allowed=undefined;};
  await assert.rejects(run(ai),hasCode('DRAFT_AUTHORIZATION'));
  assert.equal(counters.prepared,1);assert.equal(counters.streamed,0);
  state.allowed=[{provider:generator.provider,model:generator.model}];state.onPrepare=undefined;
  state.onFinish = () => {form.revision++;};
  await assert.rejects(run(ai),hasCode('POOL_STALE'));
  assert.equal(counters.streamed,1);
});

test('in-flight owner generation is single-flight, cancellation and metadata failures never leak host messages', async () => {
  const {host,run,counters,state} = harness(), entered=Promise.withResolvers(), release=Promise.withResolvers();
  state.onResolve = () => { entered.resolve(); return release.promise; };
  const pending=run(ai); await entered.promise;
  await assert.rejects(run(ai),hasCode('DRAFT_BUSY'));
  for (const controller of host.catalogRequests) controller.abort();
  await assert.rejects(pending,hasCode('ABORTED'));release.resolve();
  state.onResolve=() => {throw Error('PRIVATE');};
  await assert.rejects(run(ai),error => {
    assert.doesNotMatch(error.message+JSON.stringify(error),/PRIVATE/);return hasCode('DRAFT_METADATA')(error);
  });
  assert.equal(host.catalogRequests.size,0);assert.equal(counters.streamed,0);
});
