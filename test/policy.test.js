import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePolicy } from '../src/config.js';
import { digest } from '../src/runtime.js';
import { selectRoute, validateModel, authorized } from '../src/policy.js';
import { target as modelTarget } from './pool-fixture.js';

const target=(id,effort='low')=>modelTarget('model-'+id,effort,'provider-'+id);
const pool=(targets=[target('a'),target('b')])=>({preference:'balanced',targets});
const config=(extra={})=>({enabled:true,pool:pool(),capabilities:[],...extra});
const meta=(extra={})=>({reasoning:{efforts:['low','high']},inputModalities:['text'],contextWindow:8000,...extra});
const auth=[{provider:'provider-a',model:'model-a'},{provider:'provider-b',model:'model-b'}];
const route = (chosen, cfg=config()) => selectRoute(normalizePolicy(cfg), chosen);
const invalid=fn=>assert.throws(fn,{code:'INVALID_CONFIG'});
const noRoute=fn=>assert.throws(fn,{code:'NO_ROUTE'});

test('the absent entry returns a fresh frozen empty policy and normalizes idempotently',()=>{
  const empty=normalizePolicy();assert.equal(empty.enabled,false);assert.deepEqual(empty.capabilities,[]);
  assert.equal(Object.hasOwn(empty,'defaultModel'),false);assert.equal(empty.limits.metadataTimeoutMs,5000);
  assert.ok(Object.isFrozen(empty));assert.deepEqual(normalizePolicy(empty),empty);
  assert.notEqual(normalizePolicy().capabilities,normalizePolicy().capabilities);
  assert.equal(Object.hasOwn(empty,'teams'),false);
  const raw=config(),normalized=normalizePolicy(raw);raw.pool.targets[0].model='changed';
  assert.deepEqual(normalized.pool.targets[0],{...target('a'),enabled:true});
  for (const item of [normalized.pool,normalized.pool.targets,...normalized.pool.targets]) assert.ok(Object.isFrozen(item));
  assert.deepEqual(normalizePolicy(normalized),normalized);
  assert.deepEqual(Object.keys(normalized).sort(),['enabled','pool','capabilities','limits'].sort());
});
test('runtime policy requires a pool and rejects storage fields and old selectors',()=>{
  for (const raw of [{}, {enabled:false}, {capabilities:[]}, {pool:{targets:[]}}, {pool:null}]) invalid(()=>normalizePolicy(raw));
  for (const extra of [{schemaVersion:8},{configs:[]},{candidates:[]},{roles:[]},{manualModels:[]},
    {defaultModel:target('a')},{defaultCandidateId:'a'},{pool:{...pool(),sources:[]}}]) invalid(()=>normalizePolicy(config(extra)));
});
test('an enabled policy needs at least one enabled target and never promotes a disabled target',()=>{
  const off={...target('a'),enabled:false};
  for (const targets of [[],[off]]) {
    invalid(()=>normalizePolicy(config({pool:pool(targets)})));
    assert.equal(normalizePolicy({pool:pool(targets)}).enabled,false);
  }
  const cfg=config({pool:pool([off,target('b')])});
  noRoute(()=>route(target('a'),cfg));
  assert.equal(route(target('b'),cfg).model,'model-b');
});
test('pool targets reject unknown fields, duplicate choices, invalid limits and fake efforts',()=>{
  for(const extra of [{unknown:true},{enabled:'yes'},{limits:null},{limits:{unknown:1}},{limits:{maxPendingStarts:1}},
    {limits:{maxCreationsPerParent:1}},{limits:{maxActivePerModel:0}},{limits:{metadataTimeoutMs:1.1}},
    {limits:{maxActivePerModel:Infinity}},{pool:pool([target('a'),target('a')])}]) invalid(()=>normalizePolicy(config(extra)));
  for(const extra of [{unknown:1},{id:'a'},{name:'name'},{provider:''},{model:'m'.repeat(201)},{effort:''},
    {effort:'default'},{effort:undefined},{effort:123},{note:'x'.repeat(501)},{note:'line\nline'}]) {
    invalid(()=>normalizePolicy(config({pool:pool([{...target('a'),...extra}])})));
  }
});
test('descriptor-first checks reject getters, exotic prototypes, hidden fields, pollution and cycles',()=>{
  let invoked=0;const getter=Object.defineProperty({},'pool',{enumerable:true,get(){invoked++;return [];}});invalid(()=>normalizePolicy(getter));
  const nested=config();Object.defineProperty(nested.pool.targets[0],'model',{get(){invoked++;return 'bad';}});invalid(()=>normalizePolicy(nested));
  invalid(()=>normalizePolicy(JSON.parse('{"__proto__":{"polluted":true}}')));invalid(()=>normalizePolicy(Object.create({enabled:true})));
  invalid(()=>normalizePolicy({...config(),[Symbol('s')]:1}));invalid(()=>normalizePolicy(Object.defineProperty(config(),'hidden',{value:1})));
  const cycle=config();cycle.pool.targets.push(cycle);invalid(()=>normalizePolicy(cycle));
  const sparse=config();delete sparse.pool.targets[0];invalid(()=>normalizePolicy(sparse));
  invalid(()=>normalizePolicy(config({pool:pool(Array.from({length:4097},(_,i)=>target('p'+i)))})));
  let deep={};for(let i=0;i<40;i++)deep={nested:deep};invalid(()=>normalizePolicy(deep));assert.equal(invoked,0);assert.equal({}.polluted,undefined);
});

test('explicit routes are immutable exact choices without implicit selection',()=>{
  const cfg=config(), copy=structuredClone(cfg);
  assert.throws(()=>route(undefined,cfg),{code:'INVALID_REQUEST'});
  const selected=route(target('b'),cfg);
  assert.ok(Object.isFrozen(selected));assert.equal(selected.candidateId,'route:'+digest(['provider-b','model-b','low']));assert.equal(selected.reason,'explicit-model');
  assert.deepEqual(Object.keys(selected).sort(), ['candidateId','provider','model','effort','reason'].sort());
  assert.deepEqual(cfg,copy);
  assert.throws(()=>route(undefined,config({enabled:false})),{code:'ROUTER_DISABLED'});
});
test('only a complete exact pool target may be selected',()=>{
  let called=false;const getter=Object.defineProperty(target('b'),'model',{get(){called=true;return 'model-b';}});
  for(const value of ['missing','b',null,{},getter,{candidateId:'b',effort:'high'},{candidateId:'b',provider:'p'},Object.create(target('b'))]) assert.throws(()=>route(value),{code:'INVALID_REQUEST'});
  for(const value of [target('missing'),target('B'),target('b','high'),target('b',null)]) noRoute(()=>route(value));
  assert.equal(called,false);
  noRoute(()=>validateModel(route(target('b')),undefined,100));
  assert.equal(authorized(route(target('b')),[auth[0]]),false);
});
test('same-model options require their exact effort and share no implicit authorization',()=>{
  const cfg=config({pool:pool([target('a'),target('a','high')])});
  const selected=route(target('a','high'),cfg);assert.equal(selected.effort,'high');
  assert.equal(authorized(selected,[{...auth[0],efforts:['low']}]),false);
  noRoute(()=>validateModel(selected,meta({reasoning:{efforts:['low']}}),100));
});
test('authorization is mandatory and exact for provider, model and effort',()=>{
  for(const routes of [undefined,[],[{modelId:'a'}],[{model:'model-a'}],[auth[1]],[{provider:'PROVIDER-A',model:'model-a'}],[{...auth[0],effort:'high'}],[{...auth[0],efforts:[]}]]) assert.equal(authorized(route(target('a')),routes),false);
  assert.equal(authorized(route(target('a')),[{...auth[0],efforts:['low']}]),true);
});
test('effort null requires a resolved model with no advertised levels',()=>{
  const selected=route(target('a',null),config({pool:pool([target('a',null)])}));
  for(const reasoning of [undefined,{efforts:[]}]) validateModel(selected,meta({reasoning}),100);
  for(const reasoning of [null,{}, {efforts:null},{efforts:['low']},{efforts:['']},{efforts:['default']}]) noRoute(()=>validateModel(selected,meta({reasoning}),100));
  noRoute(()=>validateModel(route(target('a')),meta({reasoning:{efforts:[]}}),100));
  assert.equal(authorized(selected,[{...auth[0],effort:'low'}]),false);
});
test('metadata accessors are rejected without invoking adapter code',()=>{
  let reads = 0;
  for (const field of ['inputModalities', 'efforts']) {
    const list = Object.defineProperty([], '0', {get(){reads++; return 'text';}});
    const info = field === 'efforts' ? meta({reasoning:{efforts:list}}) : meta({inputModalities:list});
    noRoute(()=>validateModel(route(target('a')),info,100));
  }
  assert.equal(reads,0);
});
test('capability identity, text and finite context capacity stay authoritative',()=>{
  for(const info of [undefined,null,{},meta({provider:'other'}),meta({id:'other'}),meta({model:'other'}),meta({inputModalities:['image']}),meta({inputModalities:'text'}),meta({contextWindow:99}),meta({contextWindow:undefined}),meta({contextWindow:NaN}),meta({reasoning:{efforts:['low','low']}})]) noRoute(()=>validateModel(route(target('a')),info,100));
  for(const tokens of [-1,Infinity,undefined]) assert.throws(()=>validateModel(route(target('a')),meta(),tokens),{code:'INVALID_FACTS'});
});
