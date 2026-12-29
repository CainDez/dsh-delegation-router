import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { compilePluginConfig } from '../src/config.js';
import { embedSchema } from './sync-client-schema.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const sources = ['client.js', ...readdirSync(resolve(root, 'src')).filter(name => name.endsWith('.js')).map(name => 'src/' + name)];
for (const file of sources) {
  const result = spawnSync(process.execPath, ['--check', resolve(root, file)], { stdio: 'inherit' });
  assert.equal(result.status, 0, 'Invalid JavaScript: ' + file);
}
const pkg = JSON.parse(read('package.json'));
// All DSH 0.x updates stay loadable; only 1.0.0 and later majors require revalidation.
assert.equal(pkg.engines.dsh,'>=0.3.0-rc.2 <1.0.0-0');
assert.equal(pkg.engines.node,'^24.22.3 || >=26.13.1');
for (const name of ['tools','subagent','typert-protocol']) {
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-'+name],pkg.engines.dsh);
}
for (const path of Object.values(pkg.exports).filter(path => !path.includes('*'))) assert.ok(existsSync(resolve(root, path)), 'Missing export: ' + path);
for (const name of ['zh', 'zh-CN', 'en', 'en-US']) JSON.parse(read('locale/' + name + '.json'));
const sample = JSON.parse(read('examples/candidates.json'));
assert.equal(sample.ui.schemaVersion, 7, 'Example must use direct role targets');
compilePluginConfig(sample);
compilePluginConfig({ ui: { ...sample.ui, enabled: true } });
assert.equal(sample.ui.enabled, false, 'Example must stay opt-in');
const pool = JSON.parse(read('examples/pool.json'));
assert.equal(pool.ui.schemaVersion, 8);
assert.equal(compilePluginConfig(pool).policy.enabled, false);
const active = compilePluginConfig({ui:{...pool.ui,enabled:true}}).policy;
assert.equal(active.pool.experience, false);
assert.equal(active.defaultModel, undefined);
assert.deepEqual(active.pool.targets.filter(row=>row.enabled).map(row=>row.effort),['low','high']);
assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-api-remotes'));
const client = read('client.js');
assert.ok(client === embedSchema(client), 'Run node scripts/sync-client-schema.js after editing the shared preset schema');
assert.ok(client.includes('this.ctx.remote.models.catalog()'));
assert.ok(!client.includes('remote.session.modelCatalog'));
assert.ok(client.includes('window.__ModuleLoader__.load'));
assert.ok(client.includes("'dsh-delegation-router#delegation-router'"));
console.log('Syntax, exports, locales, classic and pool samples, and native client bindings verified.');
