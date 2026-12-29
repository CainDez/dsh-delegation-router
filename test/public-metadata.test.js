import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = relative => readFile(new URL('../' + relative, import.meta.url), 'utf8');
const manifest = JSON.parse(await read('package.json'));

test('public metadata preserves npm publish guard and independent plugin identity', () => {
  assert.equal(manifest.private, true);
  assert.equal(manifest.homepage, 'https://github.com/CainDez/dsh-delegation-router#readme');
  assert.equal(manifest.bugs.url, 'https://github.com/CainDez/dsh-delegation-router/issues');
  assert.ok(manifest.keywords.includes('dsh-plugin'));
});

test('locale aliases stay identical and describe autosave and authorization', async () => {
  for (const [canonical, alias] of [['zh-CN', 'zh'], ['en-US', 'en']]) {
    const locale = JSON.parse(await read('locale/' + canonical + '.json'));
    assert.deepEqual(locale, JSON.parse(await read('locale/' + alias + '.json')));
    assert.match(locale.meta.description, /自动保存|autosaved/i);
    assert.match(locale.meta.description, /授权|authorization/i);
  }
});

test('shipped user documentation has no broken relative Markdown links', async () => {
  const files = new Set([...manifest.files, 'package.json']);
  for (const file of manifest.files.filter(name => name.endsWith('.md'))) {
    const text = await read(file);
    for (const match of text.matchAll(/\]\(<([^>]+)>\)/g)) {
      const target = match[1].split('#')[0];
      if (/^[a-z]+:/i.test(target) || !target) continue;
      assert.ok(files.has(target), file + ': linked file is not shipped: ' + target);
      await read(target);
    }
  }
});

test('plugin manifest accepts every DSH 0.x update and gates only 1.0.0 and later', () => {
  assert.equal(manifest.engines.dsh, '>=0.3.0-rc.2 <1.0.0-0');
  for (const name of ['tools', 'subagent', 'typert-protocol']) {
    assert.equal(manifest.peerDependencies['@deepseek-ai/dsh-' + name], manifest.engines.dsh);
  }
});

test('README documents local installation and verification for the baseline host and example', async () => {
  const text = await read('README.md');
  const sample = JSON.parse(await read('examples/pool.json'));
  assert.ok(text.includes(manifest.version));
  assert.ok(sample.ui.configs.every(entry => entry.pool));
  assert.ok(text.includes('插件 → 添加插件'));
  assert.ok(text.includes(`ui.schemaVersion: ${sample.ui.schemaVersion}`));
  assert.ok(text.includes('node scripts/verify-host-matrix.js /path/to/dsh/package.json 0.3.0-rc.2'));
  assert.ok(text.includes(manifest.engines.dsh));
  assert.ok(text.includes('npm pack --ignore-scripts'));
  assert.match(text, /^node scripts\/verify-pack\.js$/m);
  assert.doesNotMatch(text, /releases\/download\//);
});
