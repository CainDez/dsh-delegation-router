// Mimic only the provider's registration/visibility contract. The separate
// offline host smoke uses the shipped registry, ToolStep and pipeline.
export const registryModule=`export class AgentToolRegistry {
  definitions=new Map(); scopes=new WeakMap();
  register(def){this.definitions.set(def.name,def);}
  set(agent,names){this.scopes.set(agent,new Set(names));}
  get(name,agent){if(agent===undefined||this.scopes.get(agent)?.has(name))return this.definitions.get(name);}
  getAll(agent){return [...this.definitions.values()].filter(def=>this.get(def.name,agent));}
}`;
