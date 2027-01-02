import {SubagentRouter,callKey,digest,normalizeRequest} from './runtime.js';
import {fail} from './errors.js';
import {decisionSnapshot} from './lifecycle.js';
import {tendencyOf} from './config.js';

// The preference guides new selections only. Everything else, including the pool
// identity and journal path, still fences preparation and executor replacement.
function executionKey(config) {
  const {preference, ...pool} = config.policy.pool;
  return digest({...config, policy: {...config.policy, pool}});
}

/** Owns one audit lock and stable call receipts across UI policy revisions. */
export class LiveRouter {
  constructor({readConfig,readRecoveryConfig=readConfig,createJournal,...dependencies}) {
    this.readConfig=readConfig;this.readRecoveryConfig=readRecoveryConfig;
    this.createJournal=createJournal;this.dependencies=dependencies;
    this.inFlight=0;this.calls=new Map();this.closed=false;
  }
  snapshot(){const config=this.readConfig();return {config,executionKey:executionKey(config),revision:digest(config.policy)};}
  pending(){return this.runtime?.pending ?? false;}
  status(){
    try {
      const {config,executionKey,revision}=this.snapshot();
      const configurationPending=!!this.runtime && (this.executionKey!==executionKey || this.runtime.revision!==revision);
      return {enabled:config.policy.enabled,configuredDelegationTendency:tendencyOf(config.policy),
        configuredRevision:revision,activeRevision:this.runtime?.revision??null,configurationPending,switchingBlocked:this.inFlight>0||this.pending(),inFlight:this.inFlight};
    }catch(error){return {enabled:false,configurationError:{code:error.code??'INVALID_CONFIG',message:error.message},activeRevision:this.runtime?.revision??null,inFlight:this.inFlight};}
  }
  decisions(parent,options={}){
    // A status read must not instantiate a runtime or acquire a journal lock.
    return this.runtime ? this.runtime.decisions(parent,options) : decisionSnapshot(parent,[],options);
  }
  validateUpdate(config){
    if(!this.runtime)return;
    if(executionKey(config)===this.executionKey)return;
    if(config.auditFile!==this.auditFile)fail('AUDIT_PATH_RELOAD_REQUIRED','Audit journal changes require disabling and reviewing the plugin before a fresh load');
    if(config.policy.enabled&&(this.inFlight||this.pending()))fail('CONFIG_BUSY','Wait for existing preparation and child work to settle before changing an enabled policy');
  }
  ensure(recovery=false){
    if(this.closed)fail('ROUTER_DISABLED','Router has been disposed');
    // Outstanding work belongs to the original audit owner even if the active
    // pool can no longer be read. Never use a recovery policy to admit a start.
    if(recovery&&this.runtime)return this.runtime;
    const config=recovery ? this.readRecoveryConfig() : this.readConfig();
    if(!config.policy.enabled&&!recovery)fail('ROUTER_DISABLED','Child router is disabled');
    const key=executionKey(config);
    if(this.runtime&&key===this.executionKey){
      // Keep the same child ownership, capacity reservations and recovery fences.
      this.runtime.updatePreference(config.policy.pool.preference);
      return this.runtime;
    }
    if(this.journal&&config.auditFile!==this.auditFile)fail('AUDIT_PATH_RELOAD_REQUIRED','Review outstanding children and reload the plugin before changing the audit journal');
    if(this.inFlight||this.pending())fail('CONFIG_BUSY','Configuration is saved but old work is still pending; wait for settlement before starting under the new revision');
    const fresh=!this.journal;
    if(fresh){this.journal=this.createJournal(config.auditFile);this.auditFile=config.auditFile;}
    try {
      const readAuthorization=parent=>{
        if(executionKey(this.readConfig())!==key)fail('STALE_CONFIG','Routing configuration changed during preparation; inspect the saved configuration before retrying');
        return this.dependencies.readAuthorization(parent);
      };
      const runtime=new SubagentRouter({...this.dependencies,readAuthorization,config:config.policy,journal:this.journal});
      this.runtime?.close();
      this.runtime=runtime;this.executionKey=key;
      return runtime;
    }catch(error){if(fresh){this.journal.close();this.journal=undefined;this.auditFile=undefined;}throw error;}
  }
  run(parent,args,exec){
    const request=normalizeRequest(args);
    // Replay the original receipt even if the active pool has changed or is now disabled.
    const key=callKey(parent,exec), fingerprint=digest(request);
    const previous=this.calls.get(key);
    if(previous){if(previous.fingerprint!==fingerprint)fail('CALL_ID_REUSE','Call identity reused with different arguments');return previous.promise;}
    if(this.calls.size>=10000)fail('CALL_HISTORY_LIMIT','Reload only after children and audit decisions have been reconciled');
    const runtime=this.ensure();this.inFlight++;
    const promise=runtime.start(parent,request,exec).finally(()=>{this.inFlight--;});
    this.calls.set(key,{fingerprint,promise});return promise;
  }
  settle(parentId,childId,evidence){if(!this.closed)this.runtime?.settle(parentId,childId,evidence);}
  reconcile(parentId,childId,evidence,expectedErrorCode){return this.ensure(true).reconcileTerminal(parentId,childId,evidence,expectedErrorCode);}
  close(){if(this.closed)return;this.closed=true;try{this.runtime?.close();}finally{this.journal?.close();}}
}
