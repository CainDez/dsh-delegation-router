import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const node='const schema=new Proxy(function(){return schema},{get(){return schema},apply(){return schema}}); export default schema; export const z=schema;';
const modules={
 '@deepseek-ai/cordis':'export class Service{static init=Symbol.for("route-evidence-init");constructor(ctx,name){this.ctx=ctx;ctx.set(name,this)}}',
 '@deepseek-ai/schemastery':node,
 '@deepseek-ai/cosmokit':'export const isVolatile=()=>false;',
 '@deepseek-ai/dsh-tools':'export const defineTool=x=>x;',
 '@deepseek-ai/dsh-tools/pipeline':'export class AgentToolRegistry{};export class ToolExecutionPipeline{}',
};
const hook=registerHooks({resolve(s,c,n){return Object.hasOwn(modules,s)?{url:'data:text/javascript,'+encodeURIComponent(modules[s]),shortCircuit:true}:n(s,c)}});
const {parentRouteSnapshot}=await import('../src/authorization.js');
const {default:Service}=await import('../src/plugin.js');
hook.deregister();
test('route snapshots expose only actual route fields, not credentials/options',()=>{
 const config={provider:'actual',model:'actual-model',reasoningEffort:'high',apiKey:'DO_NOT_EXPOSE',candidate:'unchanged'};
 const parent={options:{provider:'old'},model:{current:()=>config},session:{requestHeader:()=>assert.fail('obsolete request')}};
 assert.deepEqual(parentRouteSnapshot(parent),{provider:'actual',model:'actual-model',effort:'high'});
 assert.equal(JSON.stringify(parentRouteSnapshot(parent)).includes('DO_NOT_EXPOSE'),false);
});
test('delegation evidence reports concurrent parent-route changes rather than claiming unchanged',async()=>{
 let route={provider:'parent',model:'one',reasoningEffort:'low'};
 const parent={id:'root',model:{current:()=>route},session:{header:{origin:'root'}}};
 const ctx={set(){},get(){},agents:{get:()=>parent}};
 const service=new Service(ctx,{});
 service.policy={enabled:true};
 service.manager={run:async()=>{route={...route,model:'externally-changed'};return {kind:'activation',childId:'child'}}};
 const value=await service.runWithParentEvidence({}, {agent:parent});
 assert.equal(value.parentRouteUnchanged,false);assert.equal(value.parentRouteBefore.model,'one');assert.equal(value.parentRouteAfter.model,'externally-changed');
});
test('missing parent evidence cannot discard an accepted receipt or claim the route was unchanged',async()=>{
 for(const missingBefore of [false,true]) {
  const parent={id:'root',model:{current:()=>missingBefore?undefined:{provider:'p',model:'one'}},session:{header:{origin:'root'}}};
  const service=new Service({set(){},get(){},agents:{get:()=>parent}},{});
  service.manager={run:async()=>{parent.model.current=()=>{throw Error('private adapter error');};return {kind:'activation',childId:'child'};}};
  const value=await service.runWithParentEvidence({}, {agent:parent});
  assert.equal(value.childId,'child');assert.equal(value.parentRouteUnchanged,null);
  assert.equal(value.parentRouteBefore===null,missingBefore);assert.equal(value.parentRouteAfter,null);
  assert.doesNotMatch(JSON.stringify(value),/private adapter error/);
 }
});
