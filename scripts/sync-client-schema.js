// The DSH browser loader accepts a single self-contained factory, not local
// ESM imports. Keep one schema implementation and verify the embedded copy.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const clientFile = new URL('../client.js', import.meta.url);
const schemaFile = new URL('../src/config.js', import.meta.url);
const start = '    // BEGIN GENERATED POOL SCHEMA';
const end = '    // END GENERATED POOL SCHEMA';
const boundary = '// End of shared pool schema.';

export function embedSchema(client) {
  const source = readFileSync(schemaFile, 'utf8').replaceAll('\r\n', '\n');
  const first = client.indexOf(start), last = client.indexOf(end);
  assert.ok(first >= 0 && last > first && source.includes(boundary), 'Missing pool schema boundary');
  const body = source.slice(0, source.indexOf(boundary)).trimEnd().replace(/^export /gm, '');
  const newline = client.includes('\r\n') ? '\r\n' : '\n';
  const block = [start, '    // Generated from src/config.js by node scripts/sync-client-schema.js.',
    '    const configSchema = (() => {', ...body.split('\n').map(line => line && '      ' + line),
    '      return { normalizeConfigSets, initialConfig, poolDraft, DELEGATION_TENDENCIES, tendencyOf };', '    })();', ''].join(newline);
  return client.slice(0, first) + block + client.slice(last);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const before = readFileSync(clientFile, 'utf8'), after = embedSchema(before);
  if (before !== after) writeFileSync(clientFile, after);
}
