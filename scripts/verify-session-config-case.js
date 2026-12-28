import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

/** Run the registered tool against shipped Settings, approval, and tool pipeline.
 * No real profile, model adapter, or Session is opened. */
export async function verifySessionConfig({hostRequire, Router, RouterConfig, compilePluginConfig, createVolatile, Service, ToolExecutionPipeline, cleanup}) {
  const {SettingsForms} = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-settings')).href);
  const {ApprovalService} = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-user-approval')).href);
  const entry = {id:'detached-entry',options:{id:'delegation-router',config:{}},fiber:{
    uid:'detached-fiber',state:2,runtime:{Config:RouterConfig},ctx:{fiber:{}},effectiveConfig:RouterConfig({})
  }};
  const state = {writes:0, canApprove:false, audit:[], source:{ui:createVolatile(undefined)}};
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
    llm:{listProviders:()=>[{id:'local'}], listModels:()=>[{id:'configured-model'}],
      async resolveModelInfo(provider,id){return {provider,id};}, resolveCallConfig(){assert.fail('No inference preflight');}},
    agents:{get:id=>id===parent.id?parent:undefined,list:()=>[parent]},
    tools:{include(source){this.source=source;},get(name,agent){return this.source.get(name,agent);},getAll(agent){return this.source.getAll(agent);},guard(){},checkGuards:()=>undefined},
    sessionQuery:{observeSession(){assert.fail('Unexpected Session lookup');}},
    sessionProjections:{getProjections(){}},
    on(){},effect:fn=>cleanup.push(fn()),logger:{error(){}},
    events:{dispatch:()=>[]}, async waterfall(_target,event,...args){
      if(event==='approval/request'){
        assert.equal(args[0].agent,parent);
        assert.match(args[0].reason,state.writes===0 ? /configured-model/ : /"candidateId":"local-model"/);
        return 'allowed-once';
      }
      return args.at(-1)();
    },
  };
  Object.defineProperty(approval,'ctx',{value:ctx});
  const instance = Object.create(Router.prototype);
  Object.defineProperties(instance,{ctx:{value:ctx},configSource:{value:state.source},policy:{value:compilePluginConfig({}).policy}});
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
  assert.equal((await success({action:'inspect'})).preset.id,'config-1');
  const proposal = { action:'preview',candidates:[{ id:'local-model',name:'Local',provider:'local',model:'configured-model',effort:null }],default_candidate_id:'local-model' };
  let preview = await success(proposal);
  assert.equal(preview.state,'not-saved'); assert.equal(state.writes,0);
  assert.match(JSON.stringify(await run({action:'apply',preview_id:preview.previewId})),/did not grant/);
  assert.equal(state.writes,0);
  state.canApprove = true;
  preview = await success(proposal);
  const receipt = await success({action:'apply',preview_id:preview.previewId});
  assert.equal(receipt.state,'saved'); assert.equal(state.writes,1);
  assert.equal(compilePluginConfig(instance.readConfigSource()).policy.candidates[0].effort,null);
  assert.deepEqual(state.audit.map(([event,data])=>[event,data.outcome]),[['approval/asked',undefined],['approval/decided','rejected'],['approval/asked',undefined],['approval/decided','allowed-once']]);
  const roles=[{id:'lookup',name:'Lookup',levels:[{name:'Single level',criteria:'Known source',candidateId:'local-model'}]}];
  const before=(await success({action:'inspect'})).preset;
  preview = await success({action:'preview',roles});
  assert.equal(preview.state,'not-saved');assert.equal(state.writes,1);
  assert.deepEqual(preview.changes.roles.added,roles);
  assert.equal((await success({action:'apply',preview_id:preview.previewId})).state,'saved');
  assert.equal(state.writes,2);
  assert.deepEqual((await success({action:'inspect'})).preset,{...before,roles});
  assert.deepEqual(compilePluginConfig(instance.readConfigSource()).policy.roles,roles);
  assert.deepEqual(state.audit.slice(-2).map(([event,data])=>[event,data.outcome]),[['approval/asked',undefined],['approval/decided','allowed-once']]);
  return {actualSettingsCas:true,actualApprovalService:true,actualToolPipeline:true,rolesOnlyRoundTrip:true,detachedProfile:true,deniedWrites:0,approvedWrites:state.writes};
}
