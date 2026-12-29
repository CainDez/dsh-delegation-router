import test from 'node:test';
import assert from 'node:assert/strict';
import {createChildReaders,createLifecycleHandlers,decisionSnapshot,routeEvidence} from '../src/lifecycle.js';
const parent={id:'root',session:{header:{id:'root'}}};
const header={id:'child',origin:'subagent',parentSession:'root'};
const events=[{seq:0,type:'request/header',data:{header:{config:{provider:'p',model:'m',reasoningEffort:'low'}}}},{seq:1,type:'turn/start',data:{turn:1}},{seq:2,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}}];
function fixture(patch={}) {
 let disposed=0,options;
 const source={source:'prepared',header,inheritedEventCount:0,events,persistedEventCount:events.length,...patch,[Symbol.dispose](){disposed++;}};
 const readers=createChildReaders({observeSession:async(id,opt)=>{assert.equal(id,'child');options=opt;return source;}});
 return {readers,source,get disposed(){return disposed;},get options(){return options;}};
}
test('cold persisted child route is read from first own request, with lease released',async()=>{
 const f=fixture({inheritedEventCount:1,events:[{...events[0],data:{header:{config:{provider:'parent',model:'parent'}}}},...events,{...events[0],seq:3,data:{header:{config:{provider:'later',model:'later'}}}}]});
 assert.deepEqual(await f.readers.readChildRoute(parent,'child'),{provider:'p',model:'m',effort:'low'});
 assert.equal(f.disposed,1);assert.equal(f.options.projectionMode,'none');
});
test('cross-parent, wrong id and non-subagent observations reject and release leases',async()=>{
 for(const patch of [{parentSession:'other'},{id:'other'},{origin:'user'}]){
  const f=fixture({header:{...header,...patch}});
  await assert.rejects(f.readers.readChildRoute(parent,'child'),{code:'CHILD_SCOPE'});assert.equal(f.disposed,1);
 }
});
test('missing actual request never falls back to selected or Agent creation options',async()=>{
  const f=fixture({events:[]});assert.equal(await f.readers.readChildRoute(parent,'child'),null);
});
test('an unknown inherited boundary is not the first child request',async()=>{
  for(const inheritedEventCount of [undefined,-1,0.5,events.length+1]){
    const f=fixture({inheritedEventCount});
    await assert.rejects(f.readers.readChildRoute(parent,'child'),{code:'CHILD_EVIDENCE_UNAVAILABLE'});
    assert.equal(f.disposed,1);
  }
});
test('an inconsistent parent id cannot settle or consume the matching activation',async()=>{
  const settled=[],info={id:'child',local:true,runId:'r',parentSessionId:'root'};
  const handlers=createLifecycleHandlers({getSession:()=>({header}),settle:(...args)=>settled.push(args)});
  handlers.start(info);await handlers.end({...info,parentSessionId:'foreign'});assert.equal(settled.length,0);
  await handlers.end(info);assert.equal(settled.length,1);
});
test('only root can inspect and evidence reader failures remain explicit',async()=>{
 const f=fixture();await assert.rejects(f.readers.readChildRoute({id:'child',session:{header}},'child'),{code:'ROOT_ONLY'});
 await assert.rejects(createChildReaders({}).readChildRoute(parent,'child'),{code:'CHILD_EVIDENCE_UNAVAILABLE'});
 await assert.rejects(createChildReaders({observeSession:async()=>{throw Error('storage failure');}}).readChildRoute(parent,'child'),/storage failure/);
});
test('cancellation after observation releases the lease',async()=>{
 const f=fixture();const controller=new AbortController();controller.abort();
 await assert.rejects(f.readers.readChildRoute(parent,'child',controller.signal));assert.equal(f.disposed,1);
});
test('end settles after BOTH live Agent and Session registries have disposed the child',async()=>{
 let resident={header};const settled=[];
 const handlers=createLifecycleHandlers({getAgent:()=>resident?{session:resident}:undefined,getSession:()=>resident,settle:(...args)=>settled.push(args)});
 handlers.start({id:'child',runId:'epoch',local:true});resident=undefined;
 await handlers.end({id:'child',runId:'epoch',local:true,stopReason:'error'});
 assert.deepEqual(settled,[['root','child',{source:'subagent/end',runId:'epoch'}]]);
});
test('late event with no captured start uses durable ownership, not a dispatch carrier argument',async()=>{
 const f=fixture(),settled=[];
 const handlers=createLifecycleHandlers({...f.readers,settle:(...args)=>settled.push(args)});
 await handlers.end({id:'child',runId:'epoch',local:true}, {id:'forged'});
 assert.equal(settled[0][0],'root');assert.equal(f.disposed,1);
});
test('stale epoch does not consume newer start and nonlocal payload cannot settle',async()=>{
 const settled=[];const h=createLifecycleHandlers({getSession:()=>({header}),settle:(...args)=>settled.push(args)});
 h.start({id:'child',runId:'new',local:true});
 await h.end({id:'child',runId:'old',local:true});await h.end({id:'child',runId:'new',local:false});
 assert.equal(settled.length,0);await h.end({id:'child',runId:'new',local:true});assert.equal(settled.length,1);
});
test('lookup/settlement/logger errors are contained without fabricating a parent',async()=>{
 const errors=[];const h=createLifecycleHandlers({readChildOwner:async()=>{throw Error('missing');},settle:()=>assert.fail('must not settle'),onError:(...x)=>{errors.push(x);throw Error('logger');}});
 await h.end({id:'child',runId:'e',local:true});assert.equal(errors[0][1],undefined);assert.equal(errors[0][2],'child');
});
test('reconciliation proof requires persisted nonresident closed own turn',async()=>{
 await assert.rejects(fixture({persistedEventCount:2}).readers.readCompletion(parent,'child'),{code:'CHILD_NOT_SETTLED'});
 const f=fixture();assert.deepEqual(await f.readers.readCompletion(parent,'child'),{source:'persisted-turn-end',parentId:'root',childId:'child',startSeq:1,endSeq:2,reason:'completed'});
 for(const patch of [{events:[events[0],events[1],{...events[2],data:{turn:1,reason:{kind:'interrupted'}}}]},{events:[events[0],events[1],{...events[2],data:{turn:1,reason:{kind:'unknown'}}}]},{source:'live'},{events:events.slice(0,-1)},{events:[...events,{seq:3,type:'inbox/enqueue',data:{}}]},{inheritedEventCount:events.length},{events:[events[0],events[1],{...events[2],data:{turn:2,reason:{kind:'completed'}}}]}]){
  const invalid=fixture(patch);await assert.rejects(invalid.readers.readCompletion(parent,'child'),{code:'CHILD_NOT_SETTLED'});assert.equal(invalid.disposed,1);
 }
});
const failure={kind:'error',error:{code:'TRANSPORT',message:'PRIVATE_FAILURE',details:{apiKey:'PRIVATE_KEY'}}};
const failedTurn=[...events,{seq:3,type:'turn/start',data:{turn:2}},{seq:4,type:'turn/end',data:{turn:2,reason:failure}}];
test('only an exact error opt-in admits a persisted final failure, not the earlier completed turn',async()=>{
  const f=fixture({events:failedTurn,persistedEventCount:failedTurn.length});
  for(const code of [undefined,null,'','transport','OTHER']) {
    await assert.rejects(f.readers.readCompletion(parent,'child',undefined,code),{code:'CHILD_NOT_SETTLED'});
  }
  const evidence=await f.readers.readCompletion(parent,'child',undefined,'TRANSPORT');
  assert.deepEqual(evidence,{source:'persisted-turn-end',parentId:'root',childId:'child',startSeq:3,endSeq:4,reason:'error',errorCode:'TRANSPORT'});
  assert.equal(Object.isFrozen(evidence),true);assert.equal(f.disposed,6);
  await assert.rejects(fixture().readers.readCompletion(parent,'child',undefined,'TRANSPORT'),{code:'CHILD_NOT_SETTLED'});
});
test('error recovery refuses live, synthetic, inherited, malformed, duplicate or no longer final evidence',async()=>{
  const end=failedTurn.at(-1), withReason=reason=>[...failedTurn.slice(0,-1),{...end,data:{turn:2,reason}}];
  for(const patch of [
    {source:'live'},{persistedEventCount:failedTurn.length-1},{inheritedEventCount:4},{inheritedEventCount:undefined},
    {events:[]},{events:failedTurn.slice(0,-1)},{events:[...failedTurn,{seq:5,type:'inbox/enqueue'}]},
    {events:[...failedTurn,{...end,seq:5}]},{events:[...events,{...end,seq:3,data:{turn:1,reason:failure}}]},
    {events:[...failedTurn.slice(0,-1),{...end,data:{turn:1,reason:failure}}]},
    {events:[...failedTurn.slice(0,-1),{...end,seq:3}]},{events:[...failedTurn.slice(0,-1),{...end,seq:4.5}]},
    {events:[{seq:0,type:'turn/start',data:{}},{seq:1,type:'turn/end',data:{reason:failure}}]},
    ...['interrupted','cancelled','blocked','max-tokens','unknown','completed'].map(kind=>({events:withReason({...failure,kind})})),
    {events:withReason({kind:'error'})},{events:withReason({kind:'error',error:{}})},
    {events:withReason({kind:'error',error:{get code(){throw Error('do not invoke');}}})}
  ]) {
    const log=patch.events??failedTurn;
    const f=fixture({events:log,persistedEventCount:log.length,...patch});
    await assert.rejects(f.readers.readCompletion(parent,'child',undefined,'TRANSPORT'),{code:'CHILD_NOT_SETTLED'});
    assert.equal(f.disposed,1);
  }
  for(const code of ['','transport','TOKEN: secret','A'.repeat(65),123,{},null]) {
    const log=withReason({kind:'error',error:{code}});
    const f=fixture({events:log,persistedEventCount:log.length});
    await assert.rejects(f.readers.readCompletion(parent,'child',undefined,code),{code:'CHILD_NOT_SETTLED'});
  }
  const other=fixture({events:failedTurn,persistedEventCount:failedTurn.length,header:{...header,parentSession:'foreign'}});
  await assert.rejects(other.readers.readCompletion(parent,'child',undefined,'TRANSPORT'),{code:'CHILD_SCOPE'});
});
test('route evidence strips extras and never invokes route getters',()=>{
 assert.deepEqual(routeEvidence({provider:'p',model:'m',secret:'hide'}),{provider:'p',model:'m',effort:null});
 assert.equal(routeEvidence({get provider(){throw Error('getter');},model:'m'}),null);
});
test('async decision evidence is bounded, parent-scoped and independent of task success',async()=>{
 const base={parentId:'root',decisionId:'d',provider:'p',model:'m',effort:'low',policyRevision:'rev',kind:'subagent',candidateId:'fast',childId:'child'};
 const records=[{...base,status:'accepted'},{...base,status:'settled'},{...base,parentId:'other',decisionId:'secret',status:'accepted'}];
 const cards=await decisionSnapshot(parent,records,{readChildRoute:async()=>({provider:'p',model:'m',effort:'low'})});
 assert.equal(cards.length,1);assert.equal(cards[0].settled,true);assert.equal(cards[0].candidateId,'fast');assert.equal(cards[0].observed.model,'m');assert.equal(cards[0].accepted,true);
 await assert.rejects(decisionSnapshot(parent,records,{limit:101}),{code:'INVALID_REQUEST'});
});
test('unknown and unresolved recovered decisions cannot claim settlement',async()=>{
 const records=[{parentId:'root',decisionId:'d',status:'accepted',childId:'child',provider:'p',model:'m'}];
 const [card]=await decisionSnapshot(parent,records,{recovered:new Set(['d']),readChildRoute:async()=>{throw Error('missing');}});
  assert.equal(card.unknown,true);assert.equal(card.settled,false);assert.equal(card.observed,null);
  assert.equal(card.firstRequestMatches,null);
});
test('first-request matching includes exact effort and ignores subsequent model changes',async()=>{
  const f=fixture({events:[...events,{...events[0],seq:3,data:{header:{config:{provider:'later',model:'other'}}}}]});
  const base={parentId:'root',decisionId:'d',childId:'child',provider:'p',model:'m',effort:'low',status:'accepted'};
  for(const change of [{},{provider:'other'},{model:'other'},{effort:'high'},{effort:null}]){
    const [card]=await decisionSnapshot(parent,[{...base,...change}],f.readers);
    assert.equal(card.firstRequestMatches,Object.keys(change).length===0);
  }
});
