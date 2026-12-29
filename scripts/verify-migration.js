/** Read only the exported v6 ui JSON on stdin. Never print the data or write a profile. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compilePluginConfig, configuredTargets, targetKey, toDirectConfig } from '../src/config.js';
import { selectRoute } from '../src/policy.js';
import { authorizedChoices, renderGuidance } from '../src/guidance.js';
import { digest } from '../src/runtime.js';

function verify(ui) {
  assert.equal(ui.schemaVersion, 6);
  const original = structuredClone(ui);
  const next = JSON.parse(JSON.stringify(toDirectConfig(ui)));
  assert.deepEqual(ui, original);
  assert.deepEqual(toDirectConfig(next), next);
  assert.equal(next.schemaVersion, 7);
  assert.deepEqual(next.configs.map(row => row.id), ui.configs.map(row => row.id));
  for (const key of ['activeConfigId','enabled','limits']) assert.deepEqual(next[key], ui[key]);
  const target = ({provider, model, effort}) => ({provider, model, effort});
  const descriptions = new Map();
  const checks = ui.configs.map((preset, index) => {
    const migrated = next.configs[index];
    const byId = new Map(preset.candidates.map(item => [item.id, target(item)]));
    for (const {id, name, effort, description, provider, model} of preset.candidates) {
      const key = JSON.stringify([provider, model]);
      if (!descriptions.has(key)) descriptions.set(key, []);
      descriptions.get(key).push({presetId:preset.id, presetName:preset.name.trim(), id, name, effort,
        ...(description === undefined ? {} : {description})});
    }
    assert.equal(migrated.name, preset.name);
    assert.deepEqual(migrated.defaultModel, byId.get(preset.defaultCandidateId));
    assert.deepEqual(migrated.roles, preset.roles?.map(role => ({...role,
      levels:role.levels.map(({candidateId,...rest}) => ({...rest,...byId.get(candidateId)}))})));
    const unique = new Set([...byId.values()].map(targetKey));
    assert.deepEqual(new Set(configuredTargets(migrated).map(targetKey)), unique);
    const compile = stored => compilePluginConfig({ui:{...stored, activeConfigId:preset.id, enabled:!!preset.defaultCandidateId}}).policy;
    const policy = compile(next);
    assert.deepEqual(policy, compile(ui));
    let levels = 0;
    if (policy.enabled) {
      assert.deepEqual(target(selectRoute(policy)), byId.get(preset.defaultCandidateId));
      for (const role of preset.roles ?? []) for (const [i,level] of role.levels.entries()) {
        assert.deepEqual(target(selectRoute(policy, undefined, role.id, i + 1)), byId.get(level.candidateId));
        levels++;
      }
      for (const model of byId.values()) assert.deepEqual(target(selectRoute(policy, model)), model);
    }
    const authorizedRoutes = [...byId.values()];
    assert.deepEqual(new Set(authorizedChoices(policy,authorizedRoutes).models.map(targetKey)), unique);
    const guidance = renderGuidance({policy,authorizedRoutes});
    assert.ok(!policy.enabled || guidance.includes(digest(policy)));
    return {preset:index+1, defaultChecked:policy.enabled, levelsChecked:levels, manualChoicesChecked:policy.enabled ? unique.size : 0,
      guidanceChars:guidance.length, truncated:guidance.includes('Selection data is truncated')};
  });
  assert.equal(next.capabilities.length, descriptions.size);
  for (const note of next.capabilities) {
    const sources = descriptions.get(JSON.stringify([note.provider, note.model]));
    assert.deepEqual(note.sources, sources);
    const texts = new Set(sources.map(row => row.description ?? ''));
    assert.equal(note.description, texts.size === 1 ? [...texts][0] : '');
  }
  return {presets:checks,sharedModels:descriptions.size,archivedSources:next.capabilities.reduce((n,r)=>n+r.sources.length,0),
    conflictingDescriptions:next.capabilities.filter(row=>new Set(row.sources.map(item=>item.description ?? '')).size>1).length};
}

try {
  console.log(JSON.stringify(verify(JSON.parse(readFileSync(0,'utf8'))), null, 2));
} catch (error) {
  // No assertion payloads, model names, IDs or configuration excerpts in logs.
  console.error('Migration verification failed: ' + (error.code ?? error.name) + ' ' +
    (error.stack?.split('\n').find(line => line.includes('verify-migration.js:'))?.trim() ?? ''));
  process.exitCode = 1;
}
