import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

/** Run the registered tool against shipped Settings, approval, and tool pipeline.
 * No real profile, model adapter, or Session is opened. */
export async function verifySessionConfig({hostRequire, Router, RouterConfig, compilePluginConfig, createVolatile, Service, ToolExecutionPipeline, cleanup, tmp}) {
  const {SettingsForms} = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-settings')).href);
  const {ApprovalService} = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-user-approval')).href);
  const original = { provider:'local', model:'configured-model', effort:null };
  const target = { ...original, model:'replacement-model' };
  const first = {preference:'balanced',targets:[original]};
  const capability = {provider:'local',model:original.model,description:'Original description'};
  const ui = {schemaVersion:8,activeConfigId:'config-1',capabilities:[capability],configs:[
    {id:'config-1',name:'First',pool:first},
    {id:'config-2',name:'Second',pool:{preference:'economy',targets:[original]}},
  ]};
  const entry = {id:'detached-entry',options:{id:'delegation-router',config:{ui}},fiber:{
    id:'detached-fiber',isReady:true,uid:'detached-fiber',state:2,
    runtime:{Config:RouterConfig},ctx:{fiber:{}},effectiveConfig:RouterConfig({ui})
  }};
  const state = {writes:0, canApprove:false, audit:[], source:{ui:createVolatile(ui)}};
  const handlers = new Map();
  const configEditor = {
    entries:()=>[entry],
    configuration:()=>[{entry,inherited:{},override:entry.options.config}],
    async edit(row,change) {
      assert.equal(row, entry);
      const next = change(structuredClone(entry.options.config), {});
      handlers.get('internal/config')(ctx.fiber, () => next);
      compilePluginConfig(next); state.writes++;
      entry.options.config = next; entry.fiber.effectiveConfig = RouterConfig(next);
      state.source.ui = createVolatile(next.ui);
      handlers.get('app-boot/config-reload')();
    },
  };
  const settings = Object.assign(Object.create(SettingsForms.prototype),{
    ownerContext:{configEditor,emit(){}},revisions:new Map(),presentations:new Map(),
  });
  const approval = Object.assign(Object.create(ApprovalService.prototype),{
    config:{policy:'ask'},approvalProjectionHandle:{stateOf:()=>({turnOpen:true,policy:state.canApprove ? null : 'never'})},
  });
  const parent = { id:'config-parent', session:{header:{origin:'user'},append:(event,data)=>state.audit.push([event,data])} };
  const ctx = {
    reflect:{provide(name) { assert.equal(name,'delegationRouter'); }},
    fiber:{entry}, get:key=>({settings,approval,subagentModelSelection:{allowedRoutes:()=>[original,target]}})[key],
    llm:{listProviders:()=>[{id:'local'}], listModels:()=>[{id:original.model},{id:target.model}],
      async resolveModelInfo(provider,id){return {provider,id};}, resolveCallConfig(){assert.fail('No inference preflight');}},
    agents:{get:id=>id===parent.id?parent:undefined,list:()=>[parent]},
    tools:{include(source){this.source=source;},get(name,agent){return this.source.get(name,agent);},getAll(agent){return this.source.getAll(agent);},guard(){},checkGuards:()=>undefined},
    sessionQuery:{observeSession(){assert.fail('Unexpected Session lookup');}},
    sessionProjections:{getProjections(){}},
    on(name, fn){handlers.set(name, fn);},effect:fn=>cleanup.push(fn()),logger:{error(){}},
    events:{dispatch:()=>[]}, async waterfall(_target,event,...args){
      if(event==='approval/request'){
        assert.equal(args[0].agent,parent);
        assert.ok(args[0].reason.endsWith(JSON.stringify(preview.changes)),'Approval must include the exact previewed change set');
        return 'allowed-once';
      }
      return args.at(-1)();
    },
  };
  Object.defineProperty(approval,'ctx',{value:ctx});
  const {join} = await import('node:path');
  const instance = new Router(ctx,state.source);
  instance.defaultAuditFile = join(tmp,'config-review.jsonl');
  assert.equal(instance.settingsNamespace(),entry.options.id);
  await instance[Service.init]();
  const pipeline = new ToolExecutionPipeline(ctx,ctx.tools);
  let sequence = 0;
  async function run(args) {
    const prepared = await pipeline.prepare({name:'delegation_config',arguments:args,agent:parent,callId:`config-${++sequence}`,signal:new AbortController().signal});
    assert.equal(prepared.kind,'dispatch');
    const result = await pipeline.dispatch(prepared.exec);
    return pipeline.complete(prepared.exec,result);
  }
  const success = async args => {
    const outcome = await run(args);
    assert.notEqual(outcome.isError,true,JSON.stringify(outcome));
    return JSON.parse(outcome.content[0].text);
  };
  const [form] = settings.describe({redactSecrets:true});
  assert.equal(form?.applies,'live');
  const lookup = {action:'inspect',capability_provider:'local',capability_model:original.model};
  const initial = await success(lookup);
  assert.deepEqual(initial.preset,ui.configs[0]);
  assert.equal(initial.delegationTendency,'autonomous');
  assert.equal(initial.storedSchemaVersion,8);
  assert.deepEqual(initial.capability,capability);
  assert.deepEqual(initial.affectedPresets.map(({id})=>id),['config-1','config-2']);
  assert.equal((await success({action:'preview',pool:first})).state,'no-change');
  const pool = {preference:'balanced',targets:[target,original]};
  for(const old of [{default_model:original},{manual_models:[target]},{roles:[]}]) {
    assert.equal((await run({action:'preview',pool,...old})).isError,true);
  }
  assert.equal(state.writes,0);
  const note = {...capability,description:'Shared description'};
  const proposal = {action:'preview',pool,capabilities:[note]};
  let preview = await success(proposal);
  assert.equal(preview.state,'not-saved');assert.equal(preview.requiresUserApproval,true);assert.equal(state.writes,0);
  assert.deepEqual(preview.affectedPresets.map(({id})=>id),['config-1','config-2']);
  assert.equal('migration' in preview,false);
  assert.match(JSON.stringify(await run({action:'apply',preview_id:preview.previewId})),/did not grant/);
  assert.equal(state.writes,0);assert.deepEqual(entry.options.config.ui,ui);
  state.canApprove=true;
  preview=await success(proposal);
  const receipt=await success({action:'apply',preview_id:preview.previewId});
  assert.equal(receipt.state,'saved');assert.equal(state.writes,1);
  assert.equal('migration' in receipt,false);
  const livePolicy=compilePluginConfig(instance.readConfigSource()).policy;
  assert.deepEqual(livePolicy.pool.targets,pool.targets.map(row=>({...row,enabled:true})));
  assert.deepEqual(livePolicy.capabilities,[note]);
  const persisted=await success(lookup);
  assert.equal(persisted.storedSchemaVersion,8);
  assert.deepEqual(persisted.preset.pool,pool);assert.deepEqual(persisted.capability,note);
  assert.deepEqual(persisted.affectedPresets,initial.affectedPresets);
  assert.deepEqual(state.audit.map(([event,data])=>[event,data.outcome]),[['approval/asked',undefined],['approval/decided','rejected'],['approval/asked',undefined],['approval/decided','allowed-once']]);
  const adjusted={...pool,preference:'quality'};
  preview=await success({action:'preview',pool:adjusted});
  assert.equal(preview.state,'not-saved');assert.equal(state.writes,1);
  assert.deepEqual(preview.changes,{pool:{preference:{before:'balanced',after:'quality'}}});
  assert.equal((await success({action:'apply',preview_id:preview.previewId})).state,'saved');
  assert.equal(state.writes,2);
  assert.deepEqual((await success({action:'inspect'})).preset,{...persisted.preset,pool:adjusted});
  assert.equal(compilePluginConfig(instance.readConfigSource()).policy.pool.preference,'quality');
  assert.deepEqual(state.audit.slice(-2).map(([event,data])=>[event,data.outcome]),[['approval/asked',undefined],['approval/decided','allowed-once']]);
  const previous = structuredClone(entry.options.config.ui);
  const launch = { action:'preview', create_pool:{id:'new',name:'Selected',source_ids:['config-1']},activate_preset_id:'new',routing_enabled:true };
  state.canApprove=false;
  preview=await success(launch);
  assert.equal(preview.requiresUserApproval,true);
  assert.match(JSON.stringify(await run({action:'apply',preview_id:preview.previewId})),/did not grant/);
  assert.deepEqual(entry.options.config.ui,previous); assert.equal(state.writes,2);
  state.canApprove=true;
  preview=await success(launch);
  // A rejected multi-source request must not supersede the valid single-copy preview.
  const auditLength = state.audit.length;
  for (const source_ids of [['config-1','config-2'], ['config-1','config-1']]) {
    const rejected = await run({...launch, create_pool:{...launch.create_pool, source_ids}});
    assert.equal(rejected.isError,true);
  }
  assert.equal(state.audit.length,auditLength); assert.equal(state.writes,2);
  assert.deepEqual(entry.options.config.ui,previous);
  const active=await success({action:'apply',preview_id:preview.previewId});
  assert.equal(active.state,'saved'); assert.equal(active.routing.state,'active',JSON.stringify(active));
  assert.equal(active.routing.authorizedCount,2);
  assert.equal(active.routing.expectedRevision,instance.manager.status().activeRevision);
  assert.equal(active.routing.configuredRevision,active.routing.activeRevision);
  assert.equal(active.routing.preflighted,false);assert.equal(state.writes,3);
  const savedUi=entry.options.config.ui;
  assert.equal(savedUi.activeConfigId,'new'); assert.equal(savedUi.enabled,true);
  assert.deepEqual(savedUi.configs.slice(0,-1),previous.configs);assert.deepEqual(savedUi.capabilities,previous.capabilities);
  assert.deepEqual(savedUi.configs.at(-1).pool,{...livePolicy.pool,preference:'quality'});
  const tendency = {action:'preview',delegation_tendency:'balanced'};
  state.canApprove=false;
  preview=await success(tendency);
  assert.deepEqual(preview.changes,{delegationTendency:{before:'autonomous',after:'balanced'}});
  assert.equal(preview.requiresUserApproval,true);
  assert.match(JSON.stringify(await run({action:'apply',preview_id:preview.previewId})),/did not grant/);
  assert.equal(state.writes,3); assert.deepEqual(entry.options.config.ui,savedUi);
  state.canApprove=true;
  preview=await success(tendency);
  const advised=await success({action:'apply',preview_id:preview.previewId});
  assert.equal(advised.routing.state,'active'); assert.notEqual(advised.routing.activeRevision,active.routing.activeRevision);
  assert.equal(instance.manager.status().configuredDelegationTendency,'balanced');
  assert.deepEqual(entry.options.config.ui,{...savedUi,delegationTendency:'balanced'});
  // Exercise an approved preference-only write through Settings while a start is being prepared.
  const runtime = instance.runtime;
  instance.manager.inFlight++;
  try {
    preview=await success({action:'preview',pool:{...savedUi.configs.at(-1).pool,preference:'economy'}});
    const changed=await success({action:'apply',preview_id:preview.previewId});
    assert.equal(changed.state,'saved');assert.equal(changed.routing.state,'active');
    assert.notEqual(changed.routing.activeRevision,advised.routing.activeRevision);
    assert.equal(changed.routing.activeRevision,changed.routing.configuredRevision);
    assert.equal(instance.runtime,runtime);assert.equal(runtime.config.pool.preference,'economy');
  } finally { instance.manager.inFlight--; }
  for (const [args,expected] of [[{activate_preset_id:'config-2'},'active'],[{routing_enabled:false},'disabled']]) {
    preview=await success({action:'preview',...args});
    assert.equal((await success({action:'apply',preview_id:preview.previewId})).routing.state,expected);
    assert.equal((await success({action:'inspect'})).delegationTendency,'balanced');
  }
  assert.equal(state.writes,7); assert.equal(instance.manager.status().enabled,false);
  assert.equal(entry.options.config.ui.activeConfigId,'config-2');
  return {actualSettingsCas:true,actualApprovalService:true,actualToolPipeline:true,poolPreferenceRoundTrip:true,preferenceSavedDuringPreparation:true,delegationTendencyRoundTrip:true,legacyFieldsRejected:true,sharedCapabilityRoundTrip:true,multipleSourcesRejected:true,atomicPoolActivation:true,verifiedSwitchAndDisable:true,detachedProfile:true,deniedWrites:0,approvedWrites:state.writes};
}
