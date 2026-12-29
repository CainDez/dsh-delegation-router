import test from 'node:test';
import assert from 'node:assert/strict';
import { compilePluginConfig, configuredTargets, normalizePolicy, toDirectConfig } from '../src/config.js';
import { authorizedChoices, renderGuidance } from '../src/guidance.js';
import { selectRoute } from '../src/policy.js';
import { digest, normalizeRequest } from '../src/runtime.js';

const low = {provider:'p', model:'shared', effort:'low'};
const high = {...low, effort:'high'};
const plain = {provider:'p', model:'plain', effort:null};
const other = {...low, provider:'q'};
const compile = ui => compilePluginConfig({ui}).policy;
const legacy = () => ({schemaVersion:6, enabled:true, limits:{maxActivePerModel:3}, activeConfigId:'a', configs:[
  {id:'a',name:'First',defaultCandidateId:'default',candidates:[
    {id:'default',name:'Default',...low,description:'First task'},
    {id:'alias',name:'Alias',...low,description:'Alias task'},
    {id:'deep',name:'Deep',...high,description:'Hard task'},
    {id:'extra',name:'Unused',...plain,description:'Plain note'},
    {id:'backup',name:'Backup',...plain,description:'Plain note'}
  ],roles:[{id:'check',name:'Check',handoff:'Return for details',levels:[
    {name:'Simple',criteria:'One file',candidateId:'alias'},
    {name:'Complex',criteria:'Multiple files',candidateId:'deep'}
  ]}]},
  {id:'b',name:'Second',defaultCandidateId:'default',candidates:[
    {id:'default',name:'Default',...other,description:'Other provider'},
    {id:'alias',name:'Alias',...high}
  ]},
  {id:'c',name:'Empty',candidates:[]}
]});

test('migration expands preset-local IDs and deduplicates aliases without losing even empty source notes', () => {
  const input = legacy(), original = structuredClone(input);
  const out = toDirectConfig(input), saved = JSON.parse(JSON.stringify(out));
  assert.deepEqual(input,original); assert.deepEqual(toDirectConfig(saved),out);
  assert.deepEqual(out.configs[0], {id:'a',name:'First',defaultModel:low,manualModels:[plain],roles:[
    {id:'check',name:'Check',handoff:'Return for details',levels:[
      {name:'Simple',criteria:'One file',...low},{name:'Complex',criteria:'Multiple files',...high}
    ]}
  ]});
  assert.deepEqual(out.configs[1],{id:'b',name:'Second',defaultModel:other,manualModels:[high]});
  assert.deepEqual(out.configs[2],{id:'c',name:'Empty'});
  assert.deepEqual(out.capabilities.map(({provider,model,description,sources})=>[provider,model,description,sources.length]),[
    ['p','shared','',4],['p','plain','Plain note',2],['q','shared','Other provider',1]
  ]);
  assert.deepEqual(out.capabilities[0].sources.at(-1),{presetId:'b',presetName:'Second',id:'alias',name:'Alias',effort:'high'});
  for (const preset of input.configs) {
    const active = {activeConfigId:preset.id,enabled:!!preset.defaultCandidateId};
    const before = compile({...input,...active}), after = compile({...saved,...active});
    assert.equal(digest(before),digest(after)); assert.deepEqual(before,after);
    assert.equal(digest(after),digest(normalizePolicy(after)));
    assert.doesNotMatch(JSON.stringify(after), /candidate|sources|First task|Alias task|Hard task/);
  }
  out.configs[0].roles[0].levels[0].effort='high';
  assert.equal(out.configs[0].defaultModel.effort,'low'); assert.deepEqual(input,original);
});

test('one note per provider and model covers all efforts and presets, never grants or redirects a choice', () => {
  const ui = toDirectConfig(legacy());
  const before = compile(ui);
  ui.capabilities[0].description = 'Shared analysis note';
  ui.capabilities.push({provider:'p',model:'unassigned',description:'Not a permission'});
  const primary = compile(ui), secondary = compile({...ui,activeConfigId:'b'});
  assert.notEqual(digest(primary),digest(before));
  assert.deepEqual(configuredTargets(primary),[low,high,plain]);
  assert.deepEqual(configuredTargets(secondary),[other,high]);
  const first = selectRoute(primary), byRole = selectRoute(primary,undefined,'check',1);
  assert.equal(first.candidateId,byRole.candidateId); assert.equal(first.candidateId,selectRoute(primary,low).candidateId);
  assert.equal(first.candidateId,selectRoute(before).candidateId);
  assert.notEqual(first.candidateId,selectRoute(primary,high).candidateId);
  assert.notEqual(first.candidateId,selectRoute(secondary).candidateId);
  assert.equal(selectRoute(primary,plain).effort,null);
  for (const target of [other,{...low,effort:null},{...low,effort:'max'},{...low,model:'unassigned'}]) {
    assert.throws(()=>selectRoute(primary,target),{code:'NO_ROUTE'});
  }
  const authorization = [{provider:'p',model:'shared'},other];
  for (const policy of [primary,secondary]) {
    const text = renderGuidance({policy,authorizedRoutes:authorization});
    assert.equal(text.split('Shared analysis note').length,2);
    assert.doesNotMatch(text,/Not a permission|Plain note|Alias task|First task|Hard task|sources/);
    assert.equal(text.includes('Other provider'),policy === secondary);
  }
  const highOnly = authorizedChoices(primary,[high]);
  assert.equal(highOnly.defaultModel,null); assert.deepEqual(highOnly.models,[high]);
  assert.deepEqual(highOnly.roles[0].levels[0],{name:'Simple',criteria:'One file',level:1,available:false});
  assert.equal(highOnly.roles[0].levels[1].level,2); assert.equal(highOnly.roles[0].levels[1].effort,'high');
  ui.capabilities[0].sources[0].description = 'Archival edit';
  ui.capabilities[2].description = 'Unused on the active preset';
  assert.equal(digest(compile(ui)),digest(primary));
});

test('an absent note is not a vote to publish a different preset’s task description', () => {
  const ui = legacy();
  for (const row of ui.configs[0].candidates.slice(0,3)) row.description='For this team only';
  const [note] = toDirectConfig(ui).capabilities;
  assert.equal(note.description,''); assert.equal(note.sources.length,4);
  ui.configs[1].candidates[1].description='For this team only';
  assert.equal(toDirectConfig(ui).capabilities[0].description,'For this team only');
});

test('inactive v7 targets and sources are validated before any access, including mixed v6 fields', () => {
  let reads=0;
  const unsafe = {enumerable:true,get(){reads++;return 'unexpected';}};
  for (const change of [
    ui=>{ui.configs[1].defaultModel.effort='default';},
    ui=>{delete ui.configs[1].defaultModel.effort;},
    ui=>{ui.configs[1].manualModels.push(high);},
    ui=>{ui.configs[1].candidates=[];},
    ui=>{ui.configs[0].roles[0].levels[0].candidateId='default';},
    ui=>{ui.capabilities.push({...ui.capabilities[0],sources:[]});},
    ui=>{ui.capabilities[2].sources.push(ui.capabilities[0].sources[0]);},
    ui=>{Object.defineProperty(ui.capabilities[0].sources[0],'name',unsafe);},
    ui=>{Object.defineProperty(ui.configs[1].manualModels[0],'effort',unsafe);}
  ]) {
    const input=toDirectConfig(legacy()); change(input);
    for (const check of [compile,toDirectConfig]) assert.throws(()=>check(input),{code:'INVALID_CONFIG'});
  }
  const raw=legacy(); raw.configs[1].defaultCandidateId='deep';
  assert.throws(()=>toDirectConfig(raw),{code:'INVALID_CONFIG'});
  assert.equal(reads,0);
});

test('manual requests are detached and require one complete unambiguous selector', () => {
  let reads=0;
  const task={prompt:'Task',description:'Work'};
  const target={...low}, request=normalizeRequest({...task,target}); target.model='later mutation';
  assert.deepEqual(request.target,low); assert.ok(Object.isFrozen(request.target));
  const getter=Object.defineProperty({...low},'effort',{enumerable:true,get(){reads++;return 'low';}});
  for (const extra of [{candidate_id:'default'},{target:high,role_id:'check',level:2,policy_revision:'current'},
    ...[undefined,null,'default',getter,{...low,effort:undefined},{...low,effort:'default'},{...low,id:'alias'},
      {provider:'p',model:'shared'},{...low,effort:''}].map(target=>({target}))]) {
    assert.throws(()=>normalizeRequest({...task,...extra}),{code:'INVALID_REQUEST'});
  }
  assert.equal(reads,0);
});

test('the full 32 × 128 v6 alias collection remains migratable with one shared source library', () => {
  const configs=Array.from({length:32},(_,i)=>({id:'p'+i,name:'Preset '+i,defaultCandidateId:'c0',
    candidates:Array.from({length:128},(_,j)=>({id:'c'+j,name:'Model '+j,...low,description:'Equal'}))}));
  const ui=toDirectConfig({schemaVersion:6,enabled:true,activeConfigId:'p31',configs});
  assert.equal(ui.capabilities.length,1); assert.equal(ui.capabilities[0].sources.length,4096);
  assert.equal(ui.capabilities[0].description,'Equal');
  assert.ok(ui.configs.every(row=>!('manualModels' in row)));
  assert.deepEqual(configuredTargets(compile(ui)),[low]);
});
