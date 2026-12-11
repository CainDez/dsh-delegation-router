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

test('README documents packaging and versioned remote installation', async () => {
  const text = await read('README.md');
  assert.ok(text.includes('npm pack --ignore-scripts'));
  assert.ok(text.includes('node scripts/verify-pack.js ./dsh-delegation-router-' + manifest.version + '.tgz'));
  assert.ok(text.includes('安装本地构建的 `v' + manifest.version + '`'));
  // The public install command must point to an actual release, not an unpublished local build.
  const archive = 'https://github.com/CainDez/dsh-delegation-router/releases/download/v0.14.0/dsh-delegation-router-0.14.0.tgz';
  assert.ok(text.includes('dsh plugin --profile desktop add ' + archive));
});
