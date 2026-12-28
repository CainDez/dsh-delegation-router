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
  if(context.parentURL?.startsWith(root)&&specifier.startsWith('@deepseek-ai/'))return next(pathToFileURL(req.resolve(specifier)).href,context);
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
      const text='OFFLINE_OK';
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
  const {default:Router,SubagentRouterService}=await import('../src/plugin.js');
  assert.equal(typeof SubagentRouterService,'function');assert.equal(Router,SubagentRouterService);
  const auditFile=join(tmp,'audit.jsonl');
  await ctx.plugin(Router,{ui:{schemaVersion:6,enabled:true,activeConfigId:'active',configs:[
    {id:'other',name:'Other',defaultCandidateId:'review',candidates:[{id:'review',name:'Other',provider:'offline',model:'parent',effort:'low'}]},
    {id:'active',name:'Active',defaultCandidateId:'review',candidates:[{id:'review',name:'Review',...selected},{id:'routine',name:'Routine',...routine}],
      roles:[{id:'check',name:'Check',levels:[{name:'One file',criteria:'Local check',candidateId:'routine'},{name:'System',criteria:'Cross-module',candidateId:'review'}]}]}
  ]},auditFile});
  assert.ok(ctx.get('delegationRouter')?.runtime,'Router not mounted');
  const parent={provider:'offline',model:'parent',reasoningEffort:'low'};
  handle=await ctx.agents.create({sessionId:'offline-root',agentOptions:parent,meta:{cwd:tmp}});
  const {agent}=handle;
  const step=ToolStep.capture(ctx.tools,agent);
  const names=step.declarations.map(t=>t.name);
  assert.ok(names.includes('routed_subagent'),JSON.stringify(names));
  assert.ok(!names.includes('routed_subagent_fork'));
  let i=0;
  async function call(name,args={},id='offline-'+ ++i){
    const batch=await ctx.tools.execute({agent,toolStep:step,signal:new AbortController().signal,calls:[{type:'tool-call',id,name,arguments:JSON.stringify(args)}]});
    return batch.results[0].result;
  }
  const task={description:'Offline marker',prompt:'Return OFFLINE_OK'};
  const status=await call('router_status');
  assert.equal(status.value?.routedSubagentAvailable,true,JSON.stringify(status));
  assert.equal(status.value.nativePresetRouting,false);assert.equal(status.value.nativeForkPresetRouting,false);
  assert.equal(status.value.health.defaultAuthorized,false);
  assert.deepEqual(status.value.health.blocked,['NO_AUTHORIZED_CANDIDATES']);
  const restrict=agent.ctx.tools.restrict({deny:['subagent']});
  assert.equal(ctx.tools.get('subagent',agent),undefined);
  assert.equal((await call('router_status')).value.routedSubagentAvailable,false);
  assert.equal(ctx.tools.get('routed_subagent',agent),undefined);
  restrict();
  assert.ok(ctx.tools.get('routed_subagent',agent));
  assert.deepEqual((await call('delegation_routes')).value.candidates,[]);
  assert.equal((await call('routed_subagent',task)).isError,true);
  const settingsName='tool-subagent/model-selection-settings';
  const hasNativeDefault=typeof (await host(settingsName)).default.prototype.defaultRoute==='function';
  const nativeDefault={provider:'offline',model:'native-default'};
  await mount(settingsName,{enabled:true,allowedModels:[{provider:selected.provider,model:selected.model}],
    ...(hasNativeDefault?{defaultModel:nativeDefault}:{})});
  if(hasNativeDefault)assert.deepEqual(ctx.subagentModelSelection.defaultRoute(),nativeDefault);
  assert.deepEqual(ctx.subagentModelSelection.allowedRoutes(),[{provider:'offline',model:'child'}]);
  const ready=(await call('router_status')).value.health;
  assert.equal(ready.defaultAuthorized,true);assert.equal(ready.authorizedCount,2);assert.deepEqual(ready.blocked,[]);
  const listing=(await call('delegation_routes')).value;
  assert.deepEqual(listing.candidates.map(row=>row.id),['review','routine']);
  assert.deepEqual(listing.roles[0].levels.map(l=>[l.level,l.candidateId]),[[1,'routine'],[2,'review']]);
  const byRole={...task,role_id:'check',level:1,policy_revision:listing.policy_revision};
  for(const bad of [{...byRole,candidate_id:'review'},{...byRole,level:3},{...byRole,policy_revision:'stale'}]) {
    assert.equal((await call('routed_subagent',bad)).isError,true);
  }
  assert.equal((await call('subagent',byRole)).isError,true);
  assert.equal((await call('subagent_fork',{...task,candidate_id:'review'})).isError,true);
  assert.equal((await call('routed_subagent',{...task,cwd:tmp})).isError,true);
  const unguard=ctx.tools.guard(exec=>exec.name==='subagent'?'Offline guard refused':undefined);
  const denied=await call('routed_subagent',task);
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
  const receipt=await call('routed_subagent',task,'one-start');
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
  assert.equal((await call('routed_subagent',task,'one-start')).value.childId,childId);
  assert.equal(lifecycle.length,2);
  const records=(await readFile(auditFile,'utf8')).trim().split('\n').map(line=>JSON.parse(line).status);
  assert.deepEqual(records,['intent','rejected','intent','accepted','settled']);
  // Native tools own their defaults and history. Neither may consume the
  // plugin's starred profile, write routed receipts, or change the parent.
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
  // Run a second routed creation via a non-default role mapping on the same model.
  const roleEnd=Promise.withResolvers();
  const removeEnd=ctx.on('subagent/end',info=>roleEnd.resolve(info));
  const timeout=setTimeout(()=>roleEnd.reject(Error('No end for role-mapped child')),10000);
  let roleCard;
  try {
    const roleReceipt=await call('routed_subagent',byRole);
    assert.ok(!roleReceipt.isError,JSON.stringify(roleReceipt));
    const mapped=roleReceipt.value;
    assert.equal(mapped.routingReason,'role-level');assert.equal(mapped.candidateId,'routine');
    assert.deepEqual(mapped.selected,routine);assert.equal(mapped.parentRouteUnchanged,true);
    assert.equal((await roleEnd.promise).id,mapped.childId);
    assert.deepEqual(streams.get(mapped.childId),[routine]);
    roleCard=(await call('router_status',{child_id:mapped.childId})).value.decisions.find(d=>d.childId===mapped.childId);
    assert.deepEqual([roleCard.roleId,roleCard.level,roleCard.candidateId],['check',1,'routine']);
    assert.deepEqual(roleCard.observed,routine);assert.ok(roleCard.firstRequestMatches && roleCard.settled && !roleCard.unknown);
    const trail=(await readFile(auditFile,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
    assert.deepEqual(trail.map(r=>r.status),[...records,'intent','accepted','settled']);
    assert.ok(trail.slice(-3).every(r=>r.roleId==='check' && r.level===1 && r.candidateId==='routine'));
    assert.deepEqual(agent.model.current(),parent);
  } finally {clearTimeout(timeout);removeEnd();}
  // Replacing the tool root is terminal for this fixture; removing PTC does not restore the old registry.
  assert.equal(lifecycle.length,8);
  const {PtcToolRegistry}=await host('tool-registry-ptc');
  const ptc=new PtcToolRegistry(ctx,{name:'run_code'});
  const removePtc=agent.ctx.tools.setRoot(ptc);
  const ptcStep=ToolStep.capture(ctx.tools,agent);
  assert.deepEqual(ptcStep.declarations.map(d=>d.name),['run_code']);
  const {admitted}=await import('../src/native-adapter.js');
  assert.equal(admitted(ctx.tools,'subagent',agent,ptcStep),undefined);
  assert.equal(admitted(ctx.tools,'subagent',agent,step),undefined);
  assert.equal(ctx.tools.get('routed_subagent',agent),undefined);
  assert.equal(lifecycle.length,8);
  removePtc();
  assert.deepEqual(counts,{networkAttempts:0,processAttempts:0});
  const roleRoute={roleId:roleCard.roleId,level:roleCard.level,candidateId:roleCard.candidateId,observed:roleCard.observed,firstRequestMatches:roleCard.firstRequestMatches,settled:roleCard.settled};
  console.log(JSON.stringify({hostVersion,liveCordisMount:true,realManagerActivation:true,selected,accepted:card.accepted,firstAdapterRequest:requests[0],observed:card.observed,firstRequestMatches:card.firstRequestMatches,nativeFirstRequests,settled:card.settled,records,roleRoute,parentUnchanged:true,ptcRootRefused:true,childToolsIsolated:true,profileChanged:false,...counts,paidCalls:0}));
} finally {
  await handle?.dispose();await ctx.fiber.dispose();hook.deregister();
  assert.ok(tmp.startsWith(join(tmpdir(),'router-activation-')));
  await rm(tmp,{recursive:true,force:true});
}
