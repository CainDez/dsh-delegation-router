import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfigSets, normalizePolicy } from '../src/config.js';
import { digest } from '../src/runtime.js';
import { selectRoute, validateModel, authorized } from '../src/policy.js';

const target=(id,effort='low')=>({provider:'provider-'+id,model:'model-'+id,effort});
const candidate=(id,extra={})=>({id,name:'Candidate '+id,...target(id),description:'Fixed selection',...extra});
const legacy=(candidates,defaultCandidateId='a')=>normalizeConfigSets({schemaVersion:6,enabled:true,activeConfigId:'main',
  configs:[{id:'main',name:'Main',candidates,defaultCandidateId}]}).configs[0];
const config=(extra={})=>({enabled:true,defaultModel:target('a'),manualModels:[target('b')],capabilities:[],...extra});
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
  const raw=config(),normalized=normalizePolicy(raw);raw.manualModels[0].model='changed';
  assert.deepEqual(normalized.manualModels[0],target('b'));assert.ok(Object.isFrozen(normalized.manualModels[0]));
  assert.deepEqual(normalizePolicy(normalized),normalized);
  assert.deepEqual(Object.keys(normalized).sort(),['enabled','defaultModel','manualModels','capabilities','limits'].sort());
});
test('runtime policy needs a recognized shape and rejects storage fields',()=>{
  for (const raw of [{}, {enabled:false}, config({schemaVersion:3}), config({schemaVersion:5}), config({schemaVersion:6}), config({configs:[]})]) invalid(()=>normalizePolicy(raw));
  assert.deepEqual(normalizePolicy({capabilities:[]}),normalizePolicy());
  invalid(()=>normalizePolicy({candidates:[]}));
  invalid(()=>normalizePolicy({...config(),unexpected:[]}));
});
test('an enabled policy needs an explicit default, never an implicit manual option or old id',()=>{
  for (const defaultModel of [undefined,null,'a',{},candidate('a')]) invalid(()=>normalizePolicy(config({defaultModel})));
  invalid(()=>normalizePolicy(config({defaultCandidateId:'a'})));
  const disabled=normalizePolicy({manualModels:[target('a')]});
  assert.equal(disabled.enabled,false);assert.equal(Object.hasOwn(disabled,'defaultModel'),false);
  assert.deepEqual(normalizePolicy({defaultModel:target('a')}).defaultModel,target('a'));
  invalid(()=>legacy([])); invalid(()=>legacy([candidate('a')],'missing'));
  assert.equal(legacy([candidate('a')]).defaultCandidateId,'a');
});
test('direct targets and v6 imports reject unknown fields, duplicate choices and fake efforts',()=>{
  for(const extra of [{unknown:true},{schemaVersion:1},{enabled:'yes'},{manualModels:null},{limits:null},{limits:{unknown:1}},{limits:{maxPendingStarts:1}},{limits:{maxCreationsPerParent:1}},{limits:{maxActivePerModel:0}},{limits:{metadataTimeoutMs:1.1}},{limits:{maxActivePerModel:Infinity}},{manualModels:[target('a'),target('a')]}]) invalid(()=>normalizePolicy(config(extra)));
  invalid(()=>legacy([candidate('a'),candidate('a')]));
  for(const extra of [{unknown:1},{id:'bad id'},{id:'-bad'},{name:''},{name:' spaced'},{name:'x'.repeat(121)},{name:'line\nline'},{provider:''},{model:'m'.repeat(201)},{effort:''},{effort:'default'},{effort:undefined},{effort:123},{description:'x'.repeat(1001)},{description:'line\nline'}]) {
    invalid(()=>legacy([candidate('a',extra)]));
    invalid(()=>normalizePolicy(config({manualModels:[{...target('a'),...extra}]})));
  }
  const normalized=legacy([candidate('a',{effort:null,description:''})]);
  assert.equal(normalized.candidates[0].effort,null);assert.equal(normalized.candidates[0].description,'');
  assert.deepEqual(Object.keys(normalized.candidates[0]).sort(),['id','name','provider','model','effort','description'].sort());
});
test('descriptor-first checks reject getters, exotic prototypes, hidden fields, pollution and cycles',()=>{
  let invoked=0;const getter=Object.defineProperty({},'manualModels',{enumerable:true,get(){invoked++;return [];}});invalid(()=>normalizePolicy(getter));
  const nested=config();Object.defineProperty(nested.manualModels[0],'model',{get(){invoked++;return 'bad';}});invalid(()=>normalizePolicy(nested));
  invalid(()=>normalizePolicy(JSON.parse('{"__proto__":{"polluted":true}}')));invalid(()=>normalizePolicy(Object.create({enabled:true})));
  invalid(()=>normalizePolicy({...config(),[Symbol('s')]:1}));invalid(()=>normalizePolicy(Object.defineProperty(config(),'hidden',{value:1})));
  const cycle=config();cycle.manualModels.push(cycle);invalid(()=>normalizePolicy(cycle));
  const sparse=config();delete sparse.manualModels[0];invalid(()=>normalizePolicy(sparse));
  invalid(()=>normalizePolicy(config({manualModels:Array.from({length:129},(_,i)=>target('p'+i))})));
  invalid(()=>legacy(Array.from({length:129},(_,i)=>candidate('p'+i)),'p0'));
  let deep={};for(let i=0;i<40;i++)deep={nested:deep};invalid(()=>normalizePolicy(deep));assert.equal(invoked,0);assert.equal({}.polluted,undefined);
});

test('default and explicit routes are immutable exact choices without overrides',()=>{
  const cfg=config(), copy=structuredClone(cfg);
  assert.deepEqual(route(undefined,cfg), {candidateId:'route:'+digest(['provider-a','model-a','low']),...target('a'),reason:'default-model'});
  const selected=route(target('b'),cfg);
  assert.ok(Object.isFrozen(selected));assert.equal(selected.candidateId,'route:'+digest(['provider-b','model-b','low']));assert.equal(selected.reason,'explicit-model');
  assert.deepEqual(Object.keys(selected).sort(), ['candidateId','provider','model','effort','reason'].sort());
  assert.deepEqual(cfg,copy);
  assert.throws(()=>route(undefined,config({enabled:false})),{code:'ROUTER_DISABLED'});
});
test('only a complete local target may override the default',()=>{
  let called=false;const getter=Object.defineProperty(target('b'),'model',{get(){called=true;return 'model-b';}});
  for(const value of ['missing','b',null,{},getter,{candidateId:'b',effort:'high'},{candidateId:'b',provider:'p'},Object.create(target('b'))]) assert.throws(()=>route(value),{code:'INVALID_REQUEST'});
  for(const value of [target('missing'),target('B'),target('b','high'),target('b',null)]) noRoute(()=>route(value));
  assert.equal(called,false);
  noRoute(()=>validateModel(route(target('b')),undefined,100));
  assert.equal(authorized(route(target('b')),[auth[0]]),false);
});
test('same-model options require their exact effort and share no implicit authorization',()=>{
  const cfg=config({manualModels:[target('a','high')]});
  const selected=route(target('a','high'),cfg);assert.equal(selected.effort,'high');
  assert.equal(authorized(selected,[{...auth[0],efforts:['low']}]),false);
  noRoute(()=>validateModel(selected,meta({reasoning:{efforts:['low']}}),100));
});
test('authorization is mandatory and exact for provider, model and effort',()=>{
  for(const routes of [undefined,[],[{modelId:'a'}],[{model:'model-a'}],[auth[1]],[{provider:'PROVIDER-A',model:'model-a'}],[{...auth[0],effort:'high'}],[{...auth[0],efforts:[]}]]) assert.equal(authorized(route(),routes),false);
  assert.equal(authorized(route(),[{...auth[0],efforts:['low']}]),true);
});
test('effort null requires a resolved model with no advertised levels',()=>{
  const selected=route(target('a',null),config({defaultModel:target('a',null)}));
  for(const reasoning of [undefined,{efforts:[]}]) validateModel(selected,meta({reasoning}),100);
  for(const reasoning of [null,{}, {efforts:null},{efforts:['low']},{efforts:['']},{efforts:['default']}]) noRoute(()=>validateModel(selected,meta({reasoning}),100));
  noRoute(()=>validateModel(route(),meta({reasoning:{efforts:[]}}),100));
  assert.equal(authorized(selected,[{...auth[0],effort:'low'}]),false);
});
test('metadata accessors are rejected without invoking adapter code',()=>{
  let reads = 0;
  for (const field of ['inputModalities', 'efforts']) {
    const list = Object.defineProperty([], '0', {get(){reads++; return 'text';}});
    const info = field === 'efforts' ? meta({reasoning:{efforts:list}}) : meta({inputModalities:list});
    noRoute(()=>validateModel(route(),info,100));
  }
  assert.equal(reads,0);
});
test('capability identity, text and finite context capacity stay authoritative',()=>{
  for(const info of [undefined,null,{},meta({provider:'other'}),meta({id:'other'}),meta({model:'other'}),meta({inputModalities:['image']}),meta({inputModalities:'text'}),meta({contextWindow:99}),meta({contextWindow:undefined}),meta({contextWindow:NaN}),meta({reasoning:{efforts:['low','low']}})]) noRoute(()=>validateModel(route(),info,100));
  for(const tokens of [-1,Infinity,undefined]) assert.throws(()=>validateModel(route(),meta(),tokens),{code:'INVALID_FACTS'});
});
