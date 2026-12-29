import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {registryModule} from './registry-fixture.js';
// Isolated Host API stubs: this suite never loads an installed plugin, edits a
// profile, creates an audit file, or creates a child. Production code is imported.
const schema = 'const node=new Proxy(function(){return node},{get(){return node},apply(_target,receiver,args){return receiver===undefined&&args[0]&&typeof args[0]==="object"?args[0]:node}});export default node;export const z=node;';
const modules = {
  '@deepseek-ai/cordis': 'export class Service {static init=Symbol.for("identity-test-init");constructor(ctx,name){this.ctx=ctx;ctx.services.set(name,this)}}',
  '@deepseek-ai/schemastery': schema,
  '@deepseek-ai/cosmokit': 'export const isVolatile=()=>false;',
  '@deepseek-ai/dsh-tools': 'export const defineTool=value=>value;',
  '@deepseek-ai/dsh-tools/pipeline': registryModule+'export class ToolExecutionPipeline { prepare(){} dispatch(){} complete(){} }',
};
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (Object.hasOwn(modules, specifier)) return { url: 'data:text/javascript,' + encodeURIComponent(modules[specifier]), shortCircuit: true };
  return next(specifier, context);
} });
after(() => hooks.deregister());
const { default: RouterService } = await import('../src/plugin.js');
const { createAuthorizationReader } = await import('../src/authorization.js');
const { compilePluginConfig } = await import('../src/config.js');
const read = relative => readFile(new URL('../' + relative, import.meta.url), 'utf8');
const copy = value => JSON.parse(JSON.stringify(value));
const manifest = JSON.parse(await read('package.json'));
const sample = JSON.parse(await read('examples/pool.json'));
const browserSource = await read('client.js');
let definition;
vm.runInNewContext(browserSource, { setTimeout, clearTimeout, window: { __ModuleLoader__: { load: value => { definition = value; } } } });
const client = definition.factory(name => { assert.equal(name, 'react'); return { createElement: (type, props) => ({ type, props }) }; });
const profileDir = path.join(tmpdir(), 'delegation-router-identity-profile');
function host(config = {}) {
  const services = new Map(), tools = new Map(), effects = [];
  const ctx = {
    services, get: name => name === 'profileContext' ? { dir: profileDir } : services.get(name),
    agents: { get() {},list:()=>[] }, tools: { include: source => source.getAll().forEach(tool=>tools.set(tool.name,{tool})),get(){},getAll(){},guard(){},checkGuards(){} },
    llm: { resolveModelInfo() {}, resolveCallConfig() {} }, sessionQuery: { observeSession() {} }, on() {}, effect: fn => effects.push(fn()),
    sessionProjections: { getProjections(){} }
  };
  const service = new RouterService(ctx, config);
  return { ctx, service, services, tools, dispose() { for (const off of effects.reverse()) off(); } };
}
function browserHost() {
  let snapshot = { status: 'ready', writable: true, revision: 1, value: {}, user: {} };
  const namespaces = [], slots = [], mutations = [], effects = [];
  const form = { getSnapshot: () => snapshot, subscribe: () => () => {} };
  const ctx = {
    configForms: { get: name => { namespaces.push(['form', name]); return form; }, describe: () => ({ async load() {} }) },
    locale: { bind: name => { namespaces.push(['bind', name]); return key => key; }, register: name => { namespaces.push(['locale', name]); return () => {}; } },
    remote: { $on: () => () => {}, models: { async catalog() { return { ok: true, value: { groups: [], failures: [] } }; } }, settings: { async mutate(name, ops, revision) {
      mutations.push({ name, ops: copy(ops), revision });
      snapshot = { ...snapshot, revision: revision + 1, value: { ui: copy(ops[0].value) }, user: { ui: copy(ops[0].value) } };
      return { ok: true };
    } } },
    on() {}, effect: fn => effects.push(fn()),
    slots: { inject: (_name, fn) => fn(), register: (options, component) => { slots.push({ options: copy(options), component }); return () => {}; } }
  };
  return { ctx, namespaces, slots, mutations, dispose() { for (const off of effects.reverse()) off(); } };
}

test('published manifest, repository, exports and disabled Cordis patch use the independent identity', async () => {
  assert.equal(manifest.name, 'dsh-delegation-router'); assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.repository.url, 'git+https://github.com/CainDez/dsh-delegation-router.git');
  assert.equal(manifest.exports['.'], './src/plugin.js'); assert.equal(manifest.exports['./client'], './client.js');
  assert.deepEqual(Object.keys(manifest.exports).sort(), ['.', './client', './locale/*.json', './icon', './package.json'].sort());
  for(const name of ['policy','config','ui-config','unexpected'])assert.throws(()=>import.meta.resolve(manifest.name+'/'+name),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'});
  for(const name of ['test','scripts'])assert.equal(manifest.files.includes(name),false);
  for(const name of ['@deepseek-ai/dsh-llm','@deepseek-ai/dsh-brand'])assert.equal(Object.hasOwn(manifest.peerDependencies,name),false);
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-api-remotes'));
  const patch = await read('cordis.patch.yml');
  assert.match(patch, /id: delegation-router/); assert.match(patch, /name: dsh-delegation-router/); assert.match(patch, /config: [{][}]/);
  assert.doesNotMatch(patch, /enabled: true|agent-team|subagent-router/);

});

test('actual browser module binds new locale, configuration namespace and keyed slots together', () => {
  assert.equal(definition.id, manifest.name);
  const h = browserHost(); client.apply(h.ctx);
  assert.deepEqual(h.namespaces, [['bind', 'delegationRouter'], ['locale', 'delegationRouter'], ['form', 'delegation-router']]);
  // The independent settings section registers its nav row and icon ahead of the two keyed plugin pointers.
  assert.deepEqual(h.slots.map(row => row.options), [
    { name: 'settings.section', id: 'delegation-router', order: 30 },
    { name: 'settings.section.icon', id: 'delegation-router' },
    { name: 'plugins.bundle.config', key: 'dsh-delegation-router' },
    { name: 'plugins.row.config', key: 'dsh-delegation-router#delegation-router' },
    { name: 'conversation.input.dock', id: 'delegation-router-review', order: 30 }
  ]);
  h.dispose();
});

test('browser saves the ui entry with a single revision-protected mutation', async () => {
  const h = browserHost(), editor = new client.RouterEditor(h.ctx, key => key);
  editor.edit(draft=>{draft.limits.maxActivePerModel=12;}); assert.equal(await editor.save(), true);
  assert.equal(h.mutations.length, 1); assert.equal(h.mutations[0].name, 'delegation-router'); assert.equal(h.mutations[0].revision, 1);
  assert.deepEqual(h.mutations[0].ops.map(op => [op.op, op.path]), [['set', ['ui']]]);
  assert.equal(h.mutations[0].ops[0].value.enabled, false); assert.equal(Object.hasOwn(h.mutations[0].ops[0].value,'teams'), false);
  const saved = h.mutations[0].ops[0].value;
  assert.equal(saved.schemaVersion, 8); assert.equal(saved.limits.maxActivePerModel, 12);
  assert.equal(saved.configs.length, 1); assert.equal(saved.configs[0].id, saved.activeConfigId);
  assert.deepEqual(Object.keys(saved.configs[0]).sort(), ['id', 'name', 'pool']);
  assert.deepEqual(saved.configs[0].pool.targets, []); assert.equal(saved.configs[0].pool.preference, 'balanced');
  editor.dispose(); h.dispose();
});

test('Cordis service registers only the seven supported delegation tools', async () => {
  const h = host(); await h.service[Symbol.for('identity-test-init')]();
  assert.equal(h.services.get('delegationRouter'), h.service); assert.equal(h.services.has('subagentRouter'), false);
  assert.equal(h.ctx.projection,undefined);
  assert.deepEqual([...h.tools.keys()].sort(), ['delegation_config', 'delegation_routes', 'routed_subagent', 'router_status', 'router_reconcile', 'delegation_insights', 'delegation_feedback'].sort());
  assert.equal(h.service.configuration().policy.enabled, false); assert.equal(Object.hasOwn(h.service.configuration().policy,'teams'), false);
  assert.equal(h.service.manager.status().enabled, false); assert.equal(h.service.manager.journal, undefined);
  h.dispose();
});

test('default audit directory is profile-local while explicit custom audit paths are never rewritten', () => {
  const h = host(); assert.equal(h.service.auditFile, path.join(profileDir, 'delegation-router', 'audit.jsonl'));
  const customPath = path.join(profileDir, 'custom-audit', 'audit.jsonl');
  const config = copy(sample); config.ui.enabled = true; config.auditFile = customPath;
  const before = copy(config); const explicit = host(config);
  assert.equal(explicit.service.auditFile, customPath); assert.equal(explicit.service.configuration().auditFile, customPath);
  assert.equal(compilePluginConfig(config).auditFile, customPath); assert.deepEqual(config, before);
  // Construction alone must never open, copy, recover, migrate or clear a journal.
  assert.equal(explicit.service.manager, undefined); assert.equal(h.service.manager, undefined);
});

test('authorization uses current host settings or the current parent route', () => {
  const first = { type: 'subagent/model-selection-policy', data: { allowedModels: [{ provider: 'authorized', model: 'exact' }] } };
  const original = copy(first);
  const parent = { options: Object.freeze({ provider: 'stale', model: 'stale' }), model:{current:()=>({provider:'current',model:'current'})}, session: { requestHeader: () => assert.fail('stale request') } };
  parent.session.events=[first];
  assert.deepEqual(createAuthorizationReader({get:()=>undefined})(parent), [{ provider: 'current', model: 'current' }]);
  assert.deepEqual(first,original);
  assert.throws(() => createAuthorizationReader({get:()=>({})})(parent), { code: 'AUTHORIZATION_UNAVAILABLE' });
});



test('example and UI defaults remain opt-in', () => {
  for (const input of [{}, sample]) assert.equal(compilePluginConfig(input).policy.enabled, false);
  for (const ui of [client.emptyDraft(), client.projectConfigSet(client.configSetFrom({}, 'Default'))]) {
    assert.equal(ui.enabled, false); assert.equal(ui.pool.preference, 'balanced');
    assert.deepEqual(copy(ui.pool.targets), []); assert.deepEqual(copy(ui.capabilities), []);
  }
});
