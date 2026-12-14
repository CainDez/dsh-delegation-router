import { compilePluginConfig } from '../src/config.js';

export const compileStoredConfig = ui => compilePluginConfig({ ui }).policy;

// Independent storage fixture: do not build expected writes with the client serializer.
export function singlePreset({ enabled = false, limits, candidates, defaultCandidateId }, name = 'Default preset') {
  return {
    schemaVersion: 5, enabled, activeConfigId: 'config-1',
    ...(limits === undefined ? {} : { limits: structuredClone(limits) }),
    configs: [{ id: 'config-1', name, candidates: structuredClone(candidates),
      ...(defaultCandidateId === undefined ? {} : { defaultCandidateId }) }]
  };
}
