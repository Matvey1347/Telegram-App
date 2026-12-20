// security-01 (task 351): next below 16.4.1 carries five critical GHSA; all workspaces must stay on one patched version.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FILES = [
  'package.json',
  'apps/web/package.json',
  'apps/standalone/finance/web/package.json',
  'products/finance/package.json',
];
const MIN = [16, 4, 1];
const parse = (v) => v.split('.').map(Number);
const gte = (a, b) => {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

test('next is pinned to one patched version in every workspace', () => {
  const versions = FILES.map((f) => {
    const pkg = JSON.parse(readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'));
    return pkg.dependencies?.next ?? pkg.devDependencies?.next;
  });
  assert.equal(new Set(versions).size, 1, `next pins differ: ${versions.join(', ')}`);
  assert.match(versions[0], /^\d+\.\d+\.\d+$/);
  assert.ok(gte(parse(versions[0]), MIN), `next ${versions[0]} is below ${MIN.join('.')}`);
});

test('lockfile has no next entry below the patched version', () => {
  const lock = readFileSync(new URL('../../pnpm-lock.yaml', import.meta.url), 'utf8');
  const found = [...lock.matchAll(/^ {2}next@(\d+\.\d+\.\d+)[(:]/gm)].map((m) => m[1]);
  assert.ok(found.length > 0);
  for (const v of found) assert.ok(gte(parse(v), MIN), `lock has next@${v}`);
});
