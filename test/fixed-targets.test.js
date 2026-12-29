import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveRouter } from '../src/live-router.js';
import { digest, normalizeRequest } from '../src/runtime.js';
import { normalizePolicy } from '../src/config.js';
import { MemoryJournal } from './memory-journal.js';

const target={provider:'worker-provider',model:'worker-model',effort:'high'};
const routeId='route:'+digest([target.provider,target.model,target.effort]);
const metadata={inputModalities:['text'],context:{contextWindow:100000},reasoning:{efforts:['low','high']}};
const request={prompt:'A bounded delegated task',description:'Worker task'};
function fixture(overrides={}) {
  const parent={id:'root',options:{provider:'main-provider',model:'main-model',reasoningEffort:'low'},session:{header:{origin:'root'}}};
  const calls=[],resolutions=[],prepared=[],journal=new MemoryJournal();
  const config={enabled:true,pool:{targets:[{...target}],preference:'balanced'},capabilities:[]};
  const policy = normalizePolicy(config);
  const router=new LiveRouter({readConfig:()=>({policy}),createJournal:()=>journal,
    readAuthorization:()=>[{provider:target.provider,model:target.model}],
    resolveModel:async(provider,model)=>{resolutions.push([provider,model]);return metadata;},
    preflight:async options=>{prepared.push(options);},
    invokeNative:async(args,_exec,beforeDispatch)=>{beforeDispatch();calls.push(args);return {kind:'activation',name:'worker',childId:'child-'+calls.length};},
    ...overrides});
  router.ensure();
  return {parent,router,calls,resolutions,prepared,journal,config,input:{...request,target,policy_revision:router.snapshot().revision}};
}
const exec=callId=>({callId,signal:new AbortController().signal});

test('explicit pool selection never derives worker identity or effort from the main model',async()=>{
  const f=fixture(),before=structuredClone(f.parent);
  Object.freeze(f.parent.options);Object.freeze(f.parent);
  const result=await f.router.run(f.parent,f.input,exec('fixed'));
  assert.deepEqual(result.selected,target);
  assert.equal(result.candidateId,routeId);assert.equal(result.routingReason,'explicit-model');
  assert.deepEqual(f.parent,before);assert.deepEqual(f.resolutions,[[target.provider,target.model]]);
  assert.equal(f.calls.length,1);assert.equal(f.prepared.length,1);
  assert.ok(f.prepared.every(Object.isFrozen));
  assert.equal(Object.hasOwn(result,'subagentId'),false);
});

test('pool target plans are detached frozen data and cannot be rebound through caller configuration',async()=>{
  const f=fixture();const plan=await f.router.runtime.plan(f.parent,normalizeRequest(f.input));
  for(const value of [plan,plan.route,plan.options,plan.request])assert.ok(Object.isFrozen(value));
  assert.equal(Object.hasOwn(plan,'parentRoute'),false);
  f.config.pool.targets[0].model='external-change';f.parent.options.model='different-main';
  assert.equal(plan.options.model,target.model);assert.equal(f.router.runtime.config.pool.targets[0].model,target.model);
  assert.doesNotThrow(()=>f.router.runtime.validateSelected(f.parent,plan));
});

test('main model changes during preflight and native preparation leave the authorized target fixed',async()=>{
  let f;
  f=fixture({preflight:async()=>{f.parent.options={provider:'other',model:'other-main'};},
    invokeNative:async(args,_exec,fence)=>{f.parent.options={provider:'another',model:'new-main'};fence();f.calls.push(args);return {kind:'activation',name:'worker',childId:'child'};}});
  const result=await f.router.run(f.parent,f.input,exec('changes'));
  assert.deepEqual(result.selected,target);
  assert.equal(f.calls[0].model,target.model);
});

test('different main agents use the same explicit target without a parent-model cache',async()=>{
  const f=fixture(),other={id:'other-root',options:{provider:'x',model:'y'},session:{header:{origin:'root'}}};
  const {input}=f;
  const [a,b]=await Promise.all([f.router.run(f.parent,input,exec('one')),f.router.run(other,input,exec('two'))]);
  assert.deepEqual(a.selected,b.selected);assert.equal(f.calls.length,2);
  assert.equal(a.routingReason,'explicit-model');assert.equal(b.routingReason,'explicit-model');
  assert.ok(f.journal.load().every(row=>row.candidateId===routeId&&row.modelId===JSON.stringify([target.provider,target.model])));
});

test('authorization remains authoritative when changing the main model changes the allowed routes',async()=>{
  let allowed=true;const f=fixture({readAuthorization:()=>allowed?[{provider:target.provider,model:target.model}]:[],preflight:async()=>{allowed=false;}});
  await assert.rejects(f.router.run(f.parent,f.input,exec('revoked')),{code:'STALE_AUTHORIZATION'});
  assert.equal(f.calls.length,0);assert.deepEqual(f.journal.load(),[]);
});
