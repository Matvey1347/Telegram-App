import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPreview } from './auto-preview.mjs';

test('adds one named open PR and does not add it again', async () => {
  const issues = [{ number: 188, state: 'open', body: '<!-- pr: 12, 13 -->' }];
  const added = [];
  const refs = [];
  const args = { issues, pulls: [{ number: 12 }, { number: 13 }], refs, files: async () => ['src/a'], add: async n => { added.push(n); refs.push({ kind: 'pr', number: n }); return {}; }, comment: async () => {} };
  await autoPreview(args);
  assert.deepEqual(added, [12]);
  await autoPreview({ ...args, pulls: [{ number: 12 }] });
  assert.deepEqual(added, [12]);
});

test('reports migrations and skips a conflict already reported for the same heads', async () => {
  const issues = [{ number: 188, state: 'open', body: '<!-- pr: 12, 13, 14 -->' }];
  const comments = [];
  const failures = {};
  const added = [];
  const args = { issues, pulls: [12, 13, 14].map(number => ({ number, sha: 'abc' })), refs: [], failures, previewHead: 'stand',
    files: async n => n === 12 ? ['apps/api/prisma/migrations/one/migration.sql'] : ['src/a'],
    add: async n => { added.push(n); return n === 13 ? { conflicts: ['src/a'] } : {}; },
    comment: async (...x) => comments.push(x) };
  assert.deepEqual((await autoPreview(args)).migrations, [{ issue: 188, pr: 12 }]);
  await autoPreview(args);
  assert.deepEqual(added, [13, 14]);
  assert.deepEqual(comments, [[188, 13, ['src/a']]]);
});

test('updates the one conflict comment rather than posting duplicates', async () => {
  const { reportConflict } = await import('./auto-preview.mjs');
  const comments = [];
  const writes = [];
  const gh = { all: async () => comments, call: async (path, opts) => {
    writes.push({ path, ...opts });
    if (opts.method === 'POST') comments.push({ id: 5, body: opts.body.body });
    else comments[0].body = opts.body.body;
  } };
  await reportConflict(gh, 188, 13, ['first.ts']);
  await reportConflict(gh, 188, 13, ['first.ts']);
  await reportConflict(gh, 188, 13, ['second.ts']);
  assert.deepEqual(writes.map(x => x.method), ['POST', 'PATCH']);
  assert.match(comments[0].body, /second\.ts/);
});
