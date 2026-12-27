import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('./dependency-audit.mjs', import.meta.url).pathname;
function report(responses) {
  const dir = mkdtempSync(join(tmpdir(), 'audit-report-'));
  try {
    writeFileSync(join(dir, 'pnpm'), `#!/usr/bin/env node\nconst data = ${JSON.stringify(responses)};\nconst key = process.argv.includes('--prod') ? 'prod' : process.argv.includes('--dev') ? 'dev' : 'all';\nprocess.stdout.write(JSON.stringify(data[key]));\nprocess.exit(data[key].error || data[key].metadata?.vulnerabilities?.high ? 1 : 0);\n`, { mode: 0o755 });
    return spawnSync(process.execPath, [cli], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const result = (vulnerabilities) => ({ metadata: { vulnerabilities } });

test('reports each overlapping selection separately, including empty results', () => {
  const run = report({ all: result({ high: 2 }), prod: result({ high: 1 }), dev: result({}) });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /all.*high: 2/i);
  assert.match(run.stdout, /prod.*high: 1/i);
  assert.match(run.stdout, /dev.*high: 0/i);
});

test('reports a registry failure without exposing its response', () => {
  const run = report({ all: { error: { message: 'SECRET registry response' } }, prod: result({}), dev: result({}) });
  assert.notEqual(run.status, 0);
  assert.match(run.stdout, /all.*error/i);
  assert.doesNotMatch(run.stdout + run.stderr, /SECRET/);
  assert.match(run.stdout, /prod.*high: 0/i);
});
