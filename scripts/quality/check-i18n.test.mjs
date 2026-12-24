import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("composed catalogs are checked for missing keys and interpolation mismatches", (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), "i18n-check-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  for (const relative of [
    "scripts/quality/check-i18n.mjs", "apps/web/src/i18n", "packages/shared/src/i18n/contracts.ts",
    "apps/api/src/domains/telegram/telegram-system-bot/i18n",
  ]) {
    const dest = path.join(temp, relative);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(path.join(root, relative), dest, { recursive: true });
  }
  mkdirSync(path.join(temp, "apps/web/node_modules"), { recursive: true });
  symlinkSync(path.join(root, "apps/web/node_modules/typescript"), path.join(temp, "apps/web/node_modules/typescript"));
  const check = () => spawnSync(process.execPath, [path.join(temp, "scripts/quality/check-i18n.mjs")], { encoding: "utf8" });
  assert.equal(check().status, 0);
  const fragment = path.join(temp, "apps/web/src/i18n/locales/en/common-navigation.ts");
  const original = readFileSync(fragment, "utf8");
  writeFileSync(fragment, original.replace("Showing {from} to {to} of {total} results", "Showing {from} results"));
  const mismatch = check();
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /interpolation mismatch for common\.pagination\.showing/);
  writeFileSync(fragment, original.replace('  "common.next": "Next",\n', ""));
  const missing = check();
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /extra RU key common\.next/);
});
