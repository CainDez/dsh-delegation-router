/** Real DSH Cordis, AgentLoop, Session storage and native creation with an offline adapter. */
import assert from 'node:assert/strict';
import {createRequire,registerHooks,syncBuiltinESMExports} from 'node:module';
import {pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import childProcess from 'node:child_process';

const manifest=resolve(process.argv[2]);
const {version:hostVersion}=JSON.parse(await readFile(manifest,'utf8'));
const req=createRequire(manifest);
const tmp=await mkdtemp(join(tmpdir(),'router-activation-'));
const root=new URL('../src/',import.meta.url).href;
const hook=registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.startsWith(root)&&(specifier.startsWith('@deepseek-ai/')||specifier==='zod'))return next(pathToFileURL(req.resolve(specifier)).href,context);
  return next(specifier,context);
}});
const counts={networkAttempts:0,processAttempts:0};
const block=counter=>()=>{counts[counter]++;throw Error('Offline host fixture: '+counter);};
globalThis.fetch=net.Socket.prototype.connect=tls.connect=dgram.Socket.prototype.send=block('networkAttempts');
for(const key of ['exec','execSync','execFile','execFileSync','spawn','spawnSync','fork'])childProcess[key]=block('processAttempts');
syncBuiltinESMExports();
const host=name=>import(pathToFileURL(req.resolve('@deepseek-ai/dsh-'+name)).href);
const {Context}=await import(pathToFileURL(req.resolve('@deepseek-ai/cordis')).href);
const ctx=new Context();
const requests=[],lifecycle=[];
// The host may also wake the parent to deliver a completion notification.
// Attribute streams by session, even when a fork uses the parent's model.
const streams=new Map();
let handle;
let holdChild;
try {
  const {ToolStep}=await host('tools/pipeline');
  const {LlmAdapter}=await host('llm');
  class Offline extends LlmAdapter {
    async resolveModel(provider,id){return {provider,id,name:id,inputModalities:['text'],context:{contextWindow:100000},reasoning:{efforts:[{id:'low',name:'Low'},{id:'high',name:'High'}],defaultEffort:'low'}};}
    async *stream({provider,model,reasoningEffort,sessionId}) {
      const route={provider,model,effort:reasoningEffort};
      requests.push(route);
      if(!streams.has(sessionId))streams.set(sessionId,[]);
      streams.get(sessionId).push(route);
      if (model==='child' && reasoningEffort==='low' && holdChild) await holdChild.promise;
      const text=model==='draft-generator'?'[["m1","constraints"]]':'OFFLINE_OK';
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'text-delta',index:0,text};
      yield {type:'block-end',index:0,block:{type:'text',text}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  const mount=async(name,config={})=>{const mod=await host(name);return await ctx.plugin(mod.default??mod,config);};
  await mount('session-persistence-jsonl',{root:join(tmp,'sessions')});
  for(const name of ['session-data-persisted','session-store','session-projection','session-query','system-prompt','llm','tools','tool-registry-native','agent','agent-loop'])await mount(name);
  await mount('fs-local',{cwd:tmp});
  await mount('working-directory',{defaultDirectory:tmp});
  await mount('subagent');
  await mount('subagent-spawn-in-process',{providerName:'spawn'});
  await mount('subagent-fork-in-process',{providerName:'fork'});
  await mount('tool-subagent',{provider:'spawn',modelSelection:true});
  await mount('tool-subagent',{provider:'fork',toolName:'subagent_fork',modelSelection:false});
  assert.equal(typeof ctx.subagents.registerModelRouteResolver,'undefined');
  ctx.llm.registerAdapter(['offline'],new Offline());
  const selected={provider:'offline',model:'child',effort:'high'};
  const routine={...selected,effort:'low'};
  const alternate={...selected,model:'alternate'};
  const {default:Router,SubagentRouterService}=await import('../src/plugin.js');
  assert.equal(typeof SubagentRouterService,'function');assert.equal(Router,SubagentRouterService);
  ctx.provide('profileContext',{dir:tmp});
  const {TypertRegistry}=await host('typert-registry');
  new TypertRegistry(ctx);
  const auditFile=join(tmp,'audit.jsonl');
  await ctx.plugin(Router,{ui:{schemaVersion:8,enabled:true,activeConfigId:'active',
    capabilities:[{provider:'offline',model:'child',description:'Shared note'}],configs:[
    {id:'other',name:'Other',pool:{preference:'balanced',targets:[{provider:'offline',model:'parent',effort:'low'}]}},
    {id:'active',name:'Active',pool:{preference:'balanced',targets:[selected,routine,alternate]}}
  ]},auditFile});
  assert.ok(ctx.get('delegationRouter')?.runtime,'Router not mounted');
  const parent={provider:'offline',model:'parent',reasoningEffort:'low'};
  handle=await ctx.agents.create({sessionId:'offline-root',agentOptions:parent,meta:{cwd:tmp}});
  const {agent}=handle;
  assert.ok(ctx.get('delegationRouter')?.settingsReviews,'Owner review bridge not mounted');
  assert.ok(ctx.get('delegationRouter')?.catalogRemoteError,'Settings gateway unavailable');
  assert.equal(ctx.sessionProjections.getProjections(agent.session).values.delegationRouterReview,null);
  let step=ToolStep.capture(ctx.tools,agent);
  const names=step.declarations.map(t=>t.name);
  assert.ok(names.includes('routed_subagent'),JSON.stringify(names));
  assert.ok(!names.includes('routed_subagent_fork'));
  assert.ok(names.includes('delegation_insights') && !names.includes('delegation_feedback'));
  let i=0;
  async function call(name,args={},id='offline-'+ ++i){
    const batch=await ctx.tools.execute({agent,toolStep:step,signal:new AbortController().signal,calls:[{type:'tool-call',id,name,arguments:JSON.stringify(args)}]});
    return batch.results[0].result;
  }
  const task={description:'Offline marker',prompt:'Return OFFLINE_OK'};
  const status=await call('router_status');
  assert.equal(status.value?.routedSubagentAvailable,true,JSON.stringify(status));
  assert.equal(status.value.nativePresetRouting,false);assert.equal(status.value.nativeForkPresetRouting,false);
  assert.equal('defaultAuthorized' in status.value.health,false);assert.equal(status.value.health.authorizedCount,0);
  assert.deepEqual(status.value.health.blocked,['NO_AUTHORIZED_CANDIDATES']);
  const restrict=agent.ctx.tools.restrict({deny:['subagent']});
  assert.equal(ctx.tools.get('subagent',agent),undefined);
  assert.equal((await call('router_status')).value.routedSubagentAvailable,false);
  assert.equal(ctx.tools.get('routed_subagent',agent),undefined);
  restrict();
  assert.ok(ctx.tools.get('routed_subagent',agent));
  const unavailable=(await call('delegation_routes')).value;
  assert.deepEqual(unavailable.models,[]);assert.deepEqual(unavailable.capabilities,[]);assert.deepEqual(unavailable.pool.targets,[]);
  assert.equal((await call('routed_subagent',{...task,target:selected,policy_revision:unavailable.policy_revision})).isError,true);
  const settingsName='tool-subagent/model-selection-settings';
  const hasNativeDefault=typeof (await host(settingsName)).default.prototype.defaultRoute==='function';
  const nativeDefault={provider:'offline',model:'native-default'};
  const allowedModels=[selected,alternate].map(({provider,model})=>({provider,model}));
  await mount(settingsName,{enabled:true,allowedModels,
    ...(hasNativeDefault?{defaultModel:nativeDefault}:{})});
  if(hasNativeDefault)assert.deepEqual(ctx.subagentModelSelection.defaultRoute(),nativeDefault);
  assert.deepEqual(ctx.subagentModelSelection.allowedRoutes(),allowedModels);
  const ready=(await call('router_status')).value.health;
  assert.equal('defaultAuthorized' in ready,false);assert.equal(ready.authorizedCount,3);assert.deepEqual(ready.blocked,[]);
  const listing=(await call('delegation_routes')).value;
  assert.deepEqual(listing.models,[selected,routine,alternate]);
  assert.deepEqual(listing.pool.targets,listing.models.map(target=>({...target,enabled:true})));
  assert.deepEqual(listing.capabilities,[{provider:'offline',model:'child',description:'Shared note'}]);
  assert.ok(!('roles' in listing || 'defaultModel' in listing));
  const selection={...task,target:selected,policy_revision:listing.policy_revision};
  for(const bad of [task,{...task,policy_revision:listing.policy_revision},{...task,target:selected},
    {...selection,target:{...selected,effort:'max'}},{...selection,target:{...alternate,effort:'low'}},
    {...selection,candidate_id:'review'},{...selection,role_id:'check',level:1},{...selection,policy_revision:'stale'},
    {...selection,cwd:tmp}]) {
    assert.equal((await call('routed_subagent',bad)).isError,true);
  }
  assert.equal((await call('subagent',{...task,role_id:'check',level:1})).isError,true);
  assert.equal((await call('subagent_fork',{...task,candidate_id:'review'})).isError,true);
  const unguard=ctx.tools.guard(exec=>exec.name==='subagent'?'Offline guard refused':undefined);
  const denied=await call('routed_subagent',selection);
  assert.match(JSON.stringify(denied),/Offline guard refused/);unguard();
  assert.equal(requests.length,0);
  const ended=Promise.withResolvers();
  let childTools;
  ctx.on('subagent/start',info=>{
    lifecycle.push(['start',info.id,info.runId]);
    const child=ctx.agents.get(info.id);
    if(child)childTools=ToolStep.capture(ctx.tools,child).declarations.map(tool=>tool.name);
  });
  ctx.on('subagent/end',info=>{lifecycle.push(['end',info.id,info.runId]);ended.resolve(info);});
  const receipt=await call('routed_subagent',selection,'one-start');
  assert.ok(!receipt.isError,JSON.stringify(receipt));
  assert.deepEqual(receipt.value.selected,selected);assert.equal(receipt.value.parentRouteUnchanged,true);
  const {childId}=receipt.value;
  assert.ok(childId && childId!==receipt.value.name);
  const timer=setTimeout(()=>ended.reject(Error('No native lifecycle end: '+JSON.stringify({requests,lifecycle}))),10000);
  try {assert.equal((await ended.promise).id,childId);} finally {clearTimeout(timer);}
  assert.deepEqual(lifecycle.map(([edge,id])=>[edge,id]),[['start',childId],['end',childId]]);
  assert.equal(lifecycle[0][2],lifecycle[1][2]);
  assert.ok(childTools && !childTools.some(name=>/^(router_|routed_|delegation_)/.test(name)));
  assert.deepEqual(requests[0],selected);
  assert.deepEqual(streams.get(childId),[selected]);
  assert.deepEqual(requests.filter(r=>r.model==='child'),[selected]);
  const evidence=await call('router_status',{child_id:childId});
  assert.deepEqual(evidence.value?.observedChildRequestRoute,selected,JSON.stringify(evidence));
  const card=evidence.value.decisions.find(d=>d.childId===childId);
  assert.deepEqual(card.selected,selected);assert.deepEqual(card.observed,selected);assert.equal(card.firstRequestMatches,true);
  assert.ok(card.accepted && card.settled && !card.unknown);
  assert.deepEqual(agent.model.current(),parent);
  assert.equal((await call('routed_subagent',selection,'one-start')).value.childId,childId);
  assert.equal(lifecycle.length,2);
  const records=(await readFile(auditFile,'utf8')).trim().split('\n').map(line=>JSON.parse(line).status);
  assert.deepEqual(records,['intent','rejected','intent','accepted','settled']);
  // Native tools own their defaults and history. Neither may consume the
  // plugin's pool, write routed receipts, or change the parent.
  const nativeFirstRequests={};
  const {createChildReaders}=await import('../src/lifecycle.js');
  const readers=createChildReaders({observeSession:ctx.sessionQuery.observeSession.bind(ctx.sessionQuery)});
  for(const name of ['subagent','subagent_fork']) {
    const done=Promise.withResolvers();
    const off=ctx.on('subagent/end',info=>{done.resolve(info);});
    const deadline=setTimeout(()=>done.reject(Error('Missing native end: '+name)),10000);
    try {
      const result=await call(name,task);
      assert.ok(!result.isError,JSON.stringify(result));
      const info=await done.promise;
      assert.equal(info.parentSessionId,agent.id);
      const first=nativeFirstRequests[name]=await readers.readChildRoute(agent,info.id);
      assert.deepEqual(first,{provider:'offline',model:name==='subagent' && hasNativeDefault ? nativeDefault.model : parent.model,effort:'low'});
      assert.deepEqual(streams.get(info.id),[first]);
      assert.deepEqual(agent.model.current(),parent);
    } finally {clearTimeout(deadline);off();}
  }
  assert.deepEqual((await readFile(auditFile,'utf8')).trim().split('\n').map(line=>JSON.parse(line).status),records);
  assert.equal(lifecycle.length,6);
  assert.equal(new Set(lifecycle.filter(([type])=>type==='start').map(([,id])=>id)).size,3);
  assert.deepEqual(streams.get(childId),[selected]);
  for(const route of streams.get(agent.id)??[])assert.deepEqual(route,{provider:parent.provider,model:parent.model,effort:parent.reasoningEffort});
  // A different effort on the same model and a different model must each reach
  // the native child as selected, with distinct audit identities and no implicit attribution.
  async function verifySelection(target,invoke=call,policy_revision=listing.policy_revision) {
    const done=Promise.withResolvers();
    const off=ctx.on('subagent/end',info=>done.resolve(info));
    const timeout=setTimeout(()=>done.reject(Error('No end for selected pool target')),10000);
    try {
      const result=await invoke('routed_subagent',{...task,target,policy_revision});
      assert.ok(!result.isError,JSON.stringify(result));
      const {childId,candidateId,selected,routingReason,parentRouteUnchanged}=result.value;
      assert.deepEqual(selected,target);assert.equal(routingReason,'explicit-model');assert.equal(parentRouteUnchanged,true);
      assert.match(candidateId,/^route:[a-f0-9]{64}$/);
      assert.equal((await done.promise).id,childId);assert.deepEqual(streams.get(childId),[target]);
      const card=(await invoke('router_status',{child_id:childId})).value.decisions.find(d=>d.childId===childId);
      assert.equal(card.candidateId,candidateId);assert.deepEqual(card.selected,target);assert.deepEqual(card.observed,target);
      assert.equal(card.policyRevision,policy_revision);
      assert.ok(card.firstRequestMatches && card.settled && !card.unknown);
      const trail=(await readFile(auditFile,'utf8')).trim().split('\n').map(line=>JSON.parse(line)).slice(-3);
      assert.deepEqual(trail.map(row=>row.status),['intent','accepted','settled']);
      assert.ok(trail.every(row=>row.candidateId===candidateId && !('roleId' in row || 'level' in row)));
      assert.deepEqual(agent.model.current(),parent);
      return {candidateId,observed:card.observed,firstRequestMatches:card.firstRequestMatches,settled:card.settled};
    } finally {clearTimeout(timeout);off();}
  }
  const secondEffortRoute=await verifySelection(routine);
  const alternateRoute=await verifySelection(alternate);
  assert.equal(new Set([receipt.value.candidateId,secondEffortRoute.candidateId,alternateRoute.candidateId]).size,3);
  const trail=(await readFile(auditFile,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(trail.map(row=>row.status),[...records,'intent','accepted','settled','intent','accepted','settled']);
  assert.equal(lifecycle.length,10);
  // Switch only the fixture's volatile source. Use the real registry, native
  // manager, session storage, journal and AgentLoop with no approval service.
  const {createVolatile}=await import(pathToFileURL(req.resolve('@deepseek-ai/cosmokit')).href);
  const router=ctx.get('delegationRouter');
  const poolConfig={auditFile,ui:createVolatile({schemaVersion:8,activeConfigId:'pool',enabled:true,capabilities:[],
    configs:[{id:'pool',name:'Pool',pool:{preference:'balanced',experience:true,targets:[routine,selected,{...alternate,enabled:false}]}}]})};
  router.manager.validateUpdate(router.configuration(poolConfig));
  router.configSource=poolConfig;
  step=ToolStep.capture(ctx.tools,agent);
  assert.ok(step.declarations.some(tool=>tool.name==='delegation_feedback'));
  const choices=(await call('delegation_routes')).value;
  assert.deepEqual(choices.models,[routine,selected]);assert.notEqual(choices.policy_revision,listing.policy_revision);
  assert.ok(!('roles' in choices || 'defaultModel' in choices || 'suggestions' in choices));
  const cold=await call('delegation_insights',{tags:['fixture']});
  assert.deepEqual(cold.value?.cases,[],JSON.stringify(cold));
  assert.equal(cold.value.experienceUnavailable,undefined);
  for (const invalid of [task,selection,{...task,target:alternate,policy_revision:choices.policy_revision},{...task,target:selected}]) {
    assert.equal((await call('routed_subagent',invalid)).isError,true);
  }
  const handoffs=[];
  let poolRevision=choices.policy_revision;
  // Keep the first offline child live across the preference commit, even on fast hosts.
  holdChild=Promise.withResolvers();
  for(const target of [routine,selected,routine]) {
    const done=Promise.withResolvers();
    let waitingFor;
    const off=ctx.on('subagent/end',info=>{if (!waitingFor || info.id===waitingFor) done.resolve(info);});
    const timer=setTimeout(()=>done.reject(Error('No native pool end')),10000);
    try {
      const admittedRevision=poolRevision;
      const result=await call('routed_subagent',{...task,target,policy_revision:admittedRevision});
      assert.ok(!result.isError,JSON.stringify(result));
      const {childId,decisionId}=result.value;
      if (holdChild) {
        const runtime=router.runtime, ui=structuredClone(poolConfig.ui.get());
        assert.ok(runtime.pending);
        ui.configs[0].pool.preference='quality';
        const changed={auditFile,ui:createVolatile(ui)};
        router.manager.validateUpdate(router.configuration(changed));
        router.configSource=changed;
        ctx.emit('app-boot/config-reload');
        const updated=(await call('delegation_routes')).value;
        assert.equal(updated.pool.preference,'quality');
        assert.notEqual(updated.policy_revision,admittedRevision);
        poolRevision=updated.policy_revision;
        assert.equal(router.runtime,runtime);assert.equal(runtime.revision,poolRevision);
        assert.equal((await call('routed_subagent',{...task,target,policy_revision:admittedRevision})).isError,true);
        // A fresh selection must start and settle while the original child is still live.
        waitingFor=childId;
        await verifySelection(selected,call,poolRevision);
        assert.ok(runtime.pending);
        assert.ok(!lifecycle.some(([edge,id])=>edge==='end' && id===childId));
        holdChild.resolve();holdChild=undefined;
      }
      assert.equal((await done.promise).id,childId);
      assert.deepEqual(streams.get(childId),[target]);
      assert.deepEqual(agent.model.current(),parent);
      assert.ok(childTools && !childTools.some(name=>/^(router_|routed_|delegation_)/.test(name)));
      const card=(await call('router_status',{child_id:childId})).value.decisions.find(row=>row.decisionId===decisionId);
      assert.ok(card?.settled && card.firstRequestMatches && !card.unknown);
      assert.equal(card.policyRevision,admittedRevision);
      const feedback=await call('delegation_feedback',{decision_id:decisionId,outcome:'first_pass',tags:['fixture']});
      assert.ok(!feedback.isError,JSON.stringify(feedback));
      assert.equal(feedback.value.record.effort,target.effort);
      handoffs.push({childId,observed:card.observed});
    } finally {holdChild?.resolve();clearTimeout(timer);off();}
  }
  assert.equal(new Set(handoffs.map(row=>row.childId)).size,3);
  assert.deepEqual(handoffs.map(row=>row.observed),[routine,selected,routine]);
  const insights=(await call('delegation_insights',{target:routine,tags:['fixture']})).value;
  assert.equal(insights.cases.length,2);assert.ok(!('suggestions' in insights));
  assert.equal(lifecycle.length,18);
  // Exercise the actual host's one-shot prepared stream without contacting a provider.
  const {buildAbilityDrafts}=await import('../src/ability-draft.js');
  const generator={...routine,model:'draft-generator'};
  const drafts=await buildAbilityDrafts({llm:ctx.llm,targets:[routine,selected],generator,language:'en',timeoutMs:5000});
  assert.equal(drafts.drafts.length,1);
  assert.match(drafts.drafts[0].generated,/untested/);
  const draftRequests=requests.filter(route=>route.model===generator.model);
  assert.deepEqual(draftRequests,[generator]);
  // Replacing the tool root is terminal for this fixture; removing PTC does not restore the old registry.
  const {PtcToolRegistry}=await host('tool-registry-ptc');
  // Only the evaluator is stubbed: the real run_code transport creates the
  // bindings and sends nested calls through the host's tool pipeline.
  let program, programResult;
  const runtime={language:'typescript',retainsState:false,release(){},
    resolve:input=>({...input,timeoutMs:60000}),
    async run(spec){
      const result=await spec.bindings[0].functions[program.name](program.args);
      programResult=result.value ?? result;
      return {output:[]};
    }
  };
  async function viaProgram(name,args={}){
    program={name,args};programResult=undefined;
    const result=await call('run_code',{code:'await tools.'+name+'('+JSON.stringify(args)+')',description:'Verify scoped program tools'});
    assert.ok(!result.isError,JSON.stringify(result));
    return {value:programResult};
  }
  const ptc=new PtcToolRegistry(ctx,{name:'run_code',runtime});
  const removePtc=agent.ctx.tools.setRoot(ptc);
  const ptcStep=ToolStep.capture(ctx.tools,agent);
  assert.deepEqual(ptcStep.declarations.map(d=>d.name),['run_code']);
  const {admitted}=await import('../src/native-adapter.js');
  assert.equal(admitted(ctx.tools,'subagent',agent,step),undefined);
  assert.equal(ctx.tools.get('routed_subagent',agent),undefined);
  assert.equal(ctx.tools.get('subagent',agent),undefined);
  step=ptcStep;
  const ptcArgs={...task,target:selected,policy_revision:poolRevision};
  assert.equal((await call('routed_subagent',ptcArgs)).isError,true);
  assert.equal(lifecycle.length,18);
  let ptcRoute=null;
  if(typeof ctx.tools.selectBaseRoot==='function' && typeof ctx.tools.getRegistration==='function' && typeof ptc.declaredBy==='function' && typeof ptc.bindings==='function'){
    const pinned=ptc.bindings(agent,step);
    for(const name of ['subagent','routed_subagent']){
      const binding=pinned.find(tool=>tool.name===name);assert.ok(binding,name);
      assert.equal(admitted(ctx.tools,name,agent,step),binding);
    }
    assert.equal((await viaProgram('router_status')).value.routedSubagentAvailable,true);
    const deny=agent.ctx.tools.restrict({deny:['subagent']});
    assert.equal(admitted(ctx.tools,'subagent',agent,step),undefined);
    assert.equal((await viaProgram('router_status')).value.routedSubagentAvailable,false);
    const restricted=ToolStep.capture(ctx.tools,agent);
    assert.ok(!ptc.bindings(agent,restricted).some(t=>t.name==='routed_subagent'));
    deny();
    assert.equal(admitted(ctx.tools,'subagent',agent,restricted),undefined);
    step=ToolStep.capture(ctx.tools,agent);
    ptcRoute=await verifySelection(selected,viaProgram,poolRevision);
    assert.equal(lifecycle.length,20);
  }else{
    assert.equal(admitted(ctx.tools,'subagent',agent,step),undefined);
  }
  removePtc();
  assert.deepEqual(counts,{networkAttempts:0,processAttempts:0});
  console.log(JSON.stringify({hostVersion,liveCordisMount:true,realManagerActivation:true,selected,accepted:card.accepted,firstAdapterRequest:requests[0],observed:card.observed,firstRequestMatches:card.firstRequestMatches,nativeFirstRequests,settled:card.settled,records,secondEffortRoute,alternateRoute,poolHandoffs:handoffs.map(row=>row.observed.effort),projectCases:insights.cases.length,offlineDraftRequests:draftRequests.length,preferenceChangedWhileActive:true,overlappingRevisions:true,parentUnchanged:true,ptcDirectRefused:true,ptcRoute,childToolsIsolated:true,profileChanged:false,...counts,paidCalls:0}));
} finally {
  await handle?.dispose();await ctx.fiber.dispose();hook.deregister();
  assert.ok(tmp.startsWith(join(tmpdir(),'router-activation-')));
  await rm(tmp,{recursive:true,force:true});
}
