// security-01 (task 351, slice 1): the two remaining critical GHSA in `pnpm audit --prod`
// (GHSA-jqcg-44mw-7w3h proxy-addr < 2.0.8, GHSA-ghv9-86vm-4v8m cross-spawn 7.0.x < 7.1.0)
// must not return to pnpm-lock.yaml.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lock = readFileSync(new URL('../../pnpm-lock.yaml', import.meta.url), 'utf8');
const parse = (v) => v.split('.').map(Number);
const gte = (a, b) => {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};
const versionsOf = (name) =>
  [...lock.matchAll(new RegExp(`^  ${name}@(\\d+\\.\\d+\\.\\d+):`, 'gm'))].map((m) => m[1]);

for (const [name, min] of [
  ['proxy-addr', '2.0.8'],
  ['cross-spawn', '7.1.0'],
]) {
  test(`${name} stays at or above the patched ${min} in the lockfile`, () => {
    const versions = versionsOf(name);
    assert.ok(versions.length > 0, `${name} missing from lockfile`);
    for (const v of versions) {
      if (name === 'cross-spawn' && parse(v)[0] !== 7) continue; // 6.x line is patched separately
      assert.ok(gte(parse(v), parse(min)), `${name}@${v} is below ${min}`);
    }
  });
}

// Task 352 (slice 2): multer < 2.2.0 carries four high GHSA (GHSA-72gw-mp4g-v24j and others);
// @nestjs/platform-express pins 2.1.1 exactly, so the fix is a root pnpm override.
test('multer stays at or above the patched 2.2.0 in the lockfile', () => {
  const versions = versionsOf('multer');
  assert.ok(versions.length > 0, 'multer missing from lockfile');
  for (const v of versions) assert.ok(gte(parse(v), parse('2.2.0')), `multer@${v} is below 2.2.0`);
});

// Task 353 (security-02, slice 1): dev-only critical GHSA. handlebars < 4.7.10 (GHSA-8r5x-fm3f-whwj,
// GHSA-p8wg-vrv2-v86f, via ts-jest) and vite < 7.3.8 (GHSA-p4f5-76q4-ffq7, via vitest) are pinned
// by root pnpm overrides.
for (const [name, min] of [
  ['handlebars', '4.7.10'],
  ['vite', '7.3.8'],
]) {
  test(`${name} stays at or above the patched ${min} in the lockfile`, () => {
    const versions = versionsOf(name);
    assert.ok(versions.length > 0, `${name} missing from lockfile`);
    for (const v of versions) assert.ok(gte(parse(v), parse(min)), `${name}@${v} is below ${min}`);
  });
}

test('tinypool is absent or patched against its critical advisories', () => {
  for (const version of versionsOf('tinypool')) {
    assert.ok(gte(parse(version), parse('2.1.2')), `tinypool@${version} is below 2.1.2`);
  }
});

// Task 369 (security-01, transport slice): telegram (teleproto) > socks > ip-address is the only
// high-severity package in the Telegram transport tree. 10.7.4 clears every advisory, high and moderate.
test('ip-address in the Telegram transport tree stays at or above the patched 10.7.4', () => {
  const versions = versionsOf('ip-address');
  assert.ok(versions.length > 0, 'ip-address missing from lockfile');
  for (const v of versions) assert.ok(gte(parse(v), parse('10.7.4')), `ip-address@${v} is below 10.7.4`);
});
