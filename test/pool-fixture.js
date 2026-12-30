export const target = (model, effort = null, provider = 'p') => ({ provider, model, effort });

// Independent storage fixture: expected CAS writes never use the client serializer.
export function singlePool({ enabled = false, delegationTendency, limits, targets = [], capabilities, pool }, name = 'Default pool') {
  return {
    schemaVersion: 8, enabled, activeConfigId: 'pool-1',
    ...(delegationTendency === undefined ? {} : { delegationTendency }),
    ...(limits === undefined ? {} : { limits: structuredClone(limits) }),
    configs: [{ id: 'pool-1', name, pool: structuredClone(pool === undefined ? { targets, preference: 'balanced' } : pool) }],
    ...(capabilities === undefined ? {} : { capabilities: structuredClone(capabilities) }),
  };
}
