import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePolicy } from '../src/config.js';
import { selectRoute, validateModel, authorized } from '../src/policy.js';

const candidate=(id,extra={})=>({id,name:'Candidate '+id,provider:'provider-'+id,model:'model-'+id,effort:'low',description:'Fixed selection',...extra});
const config=(extra={})=>({enabled:true,candidates:[candidate('a'),candidate('b')],defaultCandidateId:'a',...extra});
const meta=(extra={})=>({reasoning:{efforts:['low','high']},inputModalities:['text'],contextWindow:8000,...extra});
const auth=[{provider:'provider-a',model:'model-a'},{provider:'provider-b',model:'model-b'}];
const route = (id, cfg=config()) => selectRoute(normalizePolicy(cfg), id);
const invalid=fn=>assert.throws(fn,{code:'INVALID_CONFIG'});
const noRoute=fn=>assert.throws(fn,{code:'NO_ROUTE'});

test('the absent entry returns a fresh frozen empty policy and normalizes idempotently',()=>{
  const empty=normalizePolicy();assert.equal(empty.enabled,false);assert.deepEqual(empty.candidates,[]);
  assert.equal(Object.hasOwn(empty,'defaultCandidateId'),false);assert.equal(empty.limits.metadataTimeoutMs,5000);
  assert.ok(Object.isFrozen(empty));assert.deepEqual(normalizePolicy(empty),empty);
  assert.notEqual(normalizePolicy().candidates,normalizePolicy().candidates);
  assert.equal(Object.hasOwn(empty,'teams'),false);
  const raw=config(),normalized=normalizePolicy(raw);raw.candidates[0].name='changed';
  assert.equal(normalized.candidates[0].name,'Candidate a');assert.ok(Object.isFrozen(normalized.candidates[0]));
  assert.deepEqual(normalizePolicy(normalized),normalized);
  assert.deepEqual(Object.keys(normalized).sort(),['enabled','candidates','defaultCandidateId','limits'].sort());
});
test('runtime policy requires candidates and rejects storage fields',()=>{
  for (const raw of [{}, {enabled:false}, config({schemaVersion:3}), config({schemaVersion:5}), config({schemaVersion:6}), config({configs:[]})]) invalid(()=>normalizePolicy(raw));
  assert.deepEqual(normalizePolicy({candidates:[]}),normalizePolicy());
  invalid(()=>normalizePolicy({...config(),unexpected:[]}));
});
test('enabled configurations require a valid defaultCandidateId and at least one candidate',()=>{
  invalid(()=>normalizePolicy({...config(),defaultCandidateId:undefined}));
  invalid(()=>normalizePolicy(config({defaultCandidateId:'missing'})));
  invalid(()=>normalizePolicy(config({candidates:[]})));
  const disabled=normalizePolicy({candidates:[candidate('a')]});
  assert.equal(disabled.enabled,false);assert.equal(Object.hasOwn(disabled,'defaultCandidateId'),false);
  invalid(()=>normalizePolicy({candidates:[candidate('a')],defaultCandidateId:'missing'}));
  assert.equal(normalizePolicy({candidates:[candidate('a')],defaultCandidateId:'a'}).defaultCandidateId,'a');
});
test('strict candidate schema rejects unknown keys, malformed text, duplicate ids and fake efforts',()=>{
  for(const extra of [{unknown:true},{schemaVersion:1},{enabled:'yes'},{candidates:null},{limits:null},{limits:{unknown:1}},{limits:{maxPendingStarts:1}},{limits:{maxCreationsPerParent:1}},{limits:{maxActivePerModel:0}},{limits:{metadataTimeoutMs:1.1}},{limits:{maxActivePerModel:Infinity}},{candidates:[candidate('a'),candidate('a')]}]) invalid(()=>normalizePolicy(config(extra)));
  for(const extra of [{unknown:1},{id:'bad id'},{id:'-bad'},{name:''},{name:' spaced'},{name:'x'.repeat(121)},{name:'line\nline'},{provider:''},{model:'m'.repeat(201)},{effort:''},{effort:'default'},{effort:undefined},{effort:123},{description:'x'.repeat(1001)},{description:'line\nline'}]) invalid(()=>normalizePolicy(config({candidates:[candidate('a',extra)]})));
  const normalized=normalizePolicy(config({candidates:[candidate('a',{effort:null,description:''})]}));
  assert.equal(normalized.candidates[0].effort,null);assert.equal(normalized.candidates[0].description,'');
  assert.deepEqual(Object.keys(normalized.candidates[0]).sort(),['id','name','provider','model','effort','description'].sort());
});
test('descriptor-first checks reject getters, exotic prototypes, hidden fields, pollution and cycles',()=>{
  let invoked=0;const getter=Object.defineProperty({},'candidates',{enumerable:true,get(){invoked++;return [];}});invalid(()=>normalizePolicy(getter));
  const nested=config();Object.defineProperty(nested.candidates[0],'name',{get(){invoked++;return 'bad';}});invalid(()=>normalizePolicy(nested));
  invalid(()=>normalizePolicy(JSON.parse('{"__proto__":{"polluted":true}}')));invalid(()=>normalizePolicy(Object.create({enabled:true})));
  invalid(()=>normalizePolicy({...config(),[Symbol('s')]:1}));invalid(()=>normalizePolicy(Object.defineProperty(config(),'hidden',{value:1})));
  const cycle=config();cycle.candidates.push(cycle);invalid(()=>normalizePolicy(cycle));
  const sparse=config();delete sparse.candidates[0];invalid(()=>normalizePolicy(sparse));
  invalid(()=>normalizePolicy(config({candidates:Array.from({length:129},(_,i)=>candidate('p'+i))})));
  let deep={};for(let i=0;i<40;i++)deep={nested:deep};invalid(()=>normalizePolicy(deep));assert.equal(invoked,0);assert.equal({}.polluted,undefined);
});

test('default and explicit routes are immutable exact choices without overrides',()=>{
  const cfg=config(), copy=structuredClone(cfg);
  assert.deepEqual(route(undefined,cfg), {candidateId:'a',provider:'provider-a',model:'model-a',effort:'low',reason:'default-candidate'});
  const selected=route('b',cfg);
  assert.ok(Object.isFrozen(selected));assert.equal(selected.candidateId,'b');assert.equal(selected.reason,'explicit-candidate');
  assert.deepEqual(Object.keys(selected).sort(), ['candidateId','provider','model','effort','reason'].sort());
  assert.deepEqual(cfg,copy);
  assert.throws(()=>route(undefined,config({enabled:false})),{code:'ROUTER_DISABLED'});
});
test('only a literal local id may override the default',()=>{
  let called=false;const getter=Object.defineProperty({},'candidateId',{get(){called=true;return 'b';}});
  for(const id of ['missing','B',null,{},getter,{candidateId:'b',effort:'high'},{candidateId:'b',provider:'p'},Object.create({candidateId:'b'})]) noRoute(()=>route(id));
  assert.equal(called,false);
  noRoute(()=>validateModel(route('b'),undefined,100));
  assert.equal(authorized(route('b'),[auth[0]]),false);
});
test('same-model aliases require their exact effort and share no implicit authorization',()=>{
  const cfg=config({candidates:[candidate('a'),candidate('high',{provider:'provider-a',model:'model-a',effort:'high'})]});
  const selected=route('high',cfg);assert.equal(selected.effort,'high');
  assert.equal(authorized(selected,[{...auth[0],efforts:['low']}]),false);
  noRoute(()=>validateModel(selected,meta({reasoning:{efforts:['low']}}),100));
});
test('authorization is mandatory and exact for provider, model and effort',()=>{
  for(const routes of [undefined,[],[{modelId:'a'}],[{model:'model-a'}],[auth[1]],[{provider:'PROVIDER-A',model:'model-a'}],[{...auth[0],effort:'high'}],[{...auth[0],efforts:[]}]]) assert.equal(authorized(route(),routes),false);
  assert.equal(authorized(route(),[{...auth[0],efforts:['low']}]),true);
});
test('effort null requires a resolved model with no advertised levels',()=>{
  const selected=route('a',config({candidates:[candidate('a',{effort:null})]}));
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
