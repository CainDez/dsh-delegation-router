import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

/** Run the registered tool against shipped Settings, approval, and tool pipeline.
 * No real profile, model adapter, or Session is opened. */
export async function verifySessionConfig({hostRequire, Router, RouterConfig, compilePluginConfig, createVolatile, Service, ToolExecutionPipeline, cleanup}) {
  const {SettingsForms} = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-settings')).href);
  const {ApprovalService} = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-user-approval')).href);
  const original = { provider:'local', model:'configured-model', effort:null };
  const target = { ...original, model:'replacement-model' };
  const legacy = { schemaVersion:6,activeConfigId:'config-1',configs:[
    {id:'config-1',name:'First',defaultCandidateId:'first-model',candidates:[{id:'first-model',name:'First model',...original,description:'First description'}]},
    {id:'config-2',name:'Second',defaultCandidateId:'second-model',candidates:[{id:'second-model',name:'Second model',...original,description:'Second description'}]},
  ] };
  const entry = {id:'detached-entry',options:{id:'delegation-router',config:{ui:legacy}},fiber:{
    uid:'detached-fiber',state:2,runtime:{Config:RouterConfig},ctx:{fiber:{}},effectiveConfig:RouterConfig({ui:legacy})
  }};
  const state = {writes:0, canApprove:false, audit:[], source:{ui:createVolatile(legacy)}};
  const configEditor = {
    entries:()=>[entry],
    configuration:()=>[{entry,inherited:{},override:entry.options.config}],
    async edit(row,change) {
      assert.equal(row, entry);
      const next = change(structuredClone(entry.options.config), {});
      compilePluginConfig(next); state.writes++;
      entry.options.config = next; entry.fiber.effectiveConfig = RouterConfig(next);
      state.source.ui = createVolatile(next.ui);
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
    fiber:{entry}, get:key=>({settings,approval})[key],
    llm:{listProviders:()=>[{id:'local'}], listModels:()=>[{id:original.model},{id:target.model}],
      async resolveModelInfo(provider,id){return {provider,id};}, resolveCallConfig(){assert.fail('No inference preflight');}},
    agents:{get:id=>id===parent.id?parent:undefined,list:()=>[parent]},
    tools:{include(source){this.source=source;},get(name,agent){return this.source.get(name,agent);},getAll(agent){return this.source.getAll(agent);},guard(){},checkGuards:()=>undefined},
    sessionQuery:{observeSession(){assert.fail('Unexpected Session lookup');}},
    sessionProjections:{getProjections(){}},
    on(){},effect:fn=>cleanup.push(fn()),logger:{error(){}},
    events:{dispatch:()=>[]}, async waterfall(_target,event,...args){
      if(event==='approval/request'){
        assert.equal(args[0].agent,parent);
        assert.match(args[0].reason,state.writes===0 ? /"toSchemaVersion":7/ : /"levels":\[\{"name":"Single level"/);
        return 'allowed-once';
      }
      return args.at(-1)();
    },
  };
  Object.defineProperty(approval,'ctx',{value:ctx});
  const instance = Object.create(Router.prototype);
  Object.defineProperties(instance,{ctx:{value:ctx},configSource:{value:state.source},policy:{value:compilePluginConfig({ui:legacy}).policy}});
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
  assert.equal(initial.preset.id,'config-1');
  assert.equal(initial.storedSchemaVersion,6);
  assert.deepEqual(initial.preset.defaultModel,original);
  assert.deepEqual(initial.capability.sources.map(({description})=>description),['First description','Second description']);
  assert.equal(initial.capability.conflictingSources,true);
  assert.equal((await success({action:'preview',default_model:original})).state,'no-change');
  assert.equal(state.writes,0);
  const note = {provider:'local',model:original.model,description:'Shared description'};
  const proposal = {action:'preview',default_model:target,manual_models:[original],capabilities:[note]};
  let preview = await success(proposal);
  assert.equal(preview.state,'not-saved'); assert.equal(state.writes,0);
  assert.deepEqual(preview.affectedPresets.map(({id})=>id),['config-1','config-2']);
  assert.equal(preview.migration.fromSchemaVersion,6);
  assert.match(JSON.stringify(await run({action:'apply',preview_id:preview.previewId})),/did not grant/);
  assert.equal(state.writes,0); assert.deepEqual(entry.options.config.ui,legacy);
  state.canApprove = true;
  preview = await success(proposal);
  const receipt = await success({action:'apply',preview_id:preview.previewId});
  assert.equal(receipt.state,'saved'); assert.equal(state.writes,1);
  assert.equal(receipt.migration.toSchemaVersion,7);
  const livePolicy = compilePluginConfig(instance.readConfigSource()).policy;
  assert.deepEqual(livePolicy.defaultModel,target);
  assert.deepEqual(livePolicy.manualModels,[original]);
  assert.deepEqual(livePolicy.capabilities,[note]);
  const persisted = await success(lookup);
  assert.equal(persisted.storedSchemaVersion,7);
  assert.deepEqual(persisted.capability.sources,initial.capability.sources);
  assert.equal(persisted.capability.description,note.description);
  assert.deepEqual(state.audit.map(([event,data])=>[event,data.outcome]),[['approval/asked',undefined],['approval/decided','rejected'],['approval/asked',undefined],['approval/decided','allowed-once']]);
  const roles=[{id:'lookup',name:'Lookup',levels:[{name:'Single level',criteria:'Known source',...original}]}];
  const before=(await success({action:'inspect'})).preset;
  preview = await success({action:'preview',roles});
  assert.equal(preview.state,'not-saved');assert.equal(state.writes,1);
  assert.deepEqual(preview.changes.roles.added,roles);
  assert.equal((await success({action:'apply',preview_id:preview.previewId})).state,'saved');
  assert.equal(state.writes,2);
  assert.deepEqual((await success({action:'inspect'})).preset,{...before,roles});
  assert.deepEqual(compilePluginConfig(instance.readConfigSource()).policy.roles,roles);
  assert.deepEqual(state.audit.slice(-2).map(([event,data])=>[event,data.outcome]),[['approval/asked',undefined],['approval/decided','allowed-once']]);
  return {actualSettingsCas:true,actualApprovalService:true,actualToolPipeline:true,rolesOnlyRoundTrip:true,v6MigrationRoundTrip:true,capabilitySourcesPreserved:true,detachedProfile:true,deniedWrites:0,approvedWrites:state.writes};
}
