import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('./check-indexes.mjs', import.meta.url).pathname;
function check(sql) {
  const dir = mkdtempSync(join(tmpdir(), 'index-check-'));
  try {
    const path = join(dir, 'migration.sql');
    writeFileSync(path, sql);
    return spawnSync(process.execPath, [cli, path], { encoding: 'utf8' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('blocks non-concurrent index on an existing table', () => {
  const result = check('CREATE UNIQUE INDEX "idx" ON "Existing" ("id");');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /CONCURRENTLY/);
});

test('accepts a separate concurrent index', () => {
  assert.equal(check('CREATE INDEX CONCURRENTLY "idx" ON "Existing" ("id");').status, 0);
});

test('allows an ordinary index on a newly created table in that migration', () => {
  assert.equal(check('CREATE TABLE "New" ("id" INT); CREATE INDEX "idx" ON "New" ("id");').status, 0);
});

test('requires concurrent index in its own migration', () => {
  assert.equal(check('CREATE INDEX CONCURRENTLY "idx" ON "Existing" ("id"); SELECT 1;').status, 1);
});

test('does not trust an IF NOT EXISTS table as newly created', () => {
  assert.equal(check('CREATE TABLE IF NOT EXISTS "Existing" ("id" INT); CREATE INDEX "idx" ON "Existing" ("id");').status, 1);
});

test('does not lose an index after a semicolon in a string or comment', () => {
  assert.equal(check("SELECT ';'; /* ignored; */ CREATE INDEX idx ON existing (id);").status, 1);
});

test('refuses procedural index creation that cannot be checked safely', () => {
  assert.equal(check('DO $$ BEGIN EXECUTE \'CREATE INDEX idx ON existing (id)\'; END $$;').status, 1);
});

test('refuses dynamic SQL in procedural migrations', () => {
  assert.equal(check("DO $$ BEGIN EXECUTE 'CREATE ' || 'INDEX idx ON existing (id)'; END $$;").status, 1);
});

test('does not trust a created name after drop and rename of an existing table', () => {
  assert.equal(check('CREATE TABLE new_table (id int); DROP TABLE new_table; ALTER TABLE existing RENAME TO new_table; CREATE INDEX idx ON new_table (id);').status, 1);
});

test('CI checks only the pull request own migrations, not ones already on the base branch', () => {
  // `pull_request.base.sha` goes stale on a long-lived PR, so migrations merged
  // to main since then were reported against it. The first parent of the
  // checked-out merge commit is the base tip the PR is merged into.
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const step = workflow.split('\n').find((line) => line.includes('check-indexes.mjs') && line.includes('git diff'));
  assert.match(step, /git diff [^|]*HEAD\^1 HEAD /);
});
