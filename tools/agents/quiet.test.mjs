import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("./quiet.mjs", import.meta.url));

function run(t, command, ...args) {
  const result = spawnSync(process.execPath, [script, command, ...args], { encoding: "utf8" });
  const path = result.stdout.match(/Full log: (.+)/)?.[1];
  assert.ok(path, result.stderr);
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  return { ...result, log: readFileSync(path, "utf8"), lines: result.stdout.trim().split("\n") };
}

test("successful output is summarized while both streams are retained", t => {
  const result = run(t, process.execPath, "-e", "console.log('hello\\n'.repeat(100)); console.error('warning')");
  assert.equal(result.status, 0);
  assert.equal(result.lines.length, 1);
  assert.match(result.log, /hello/);
  assert.match(result.log, /warning/);
});

test("failure preserves exit status and shows only the first ten errors", t => {
  const result = run(t, process.execPath, "-e",
    "console.log('noise'); for (let i=1;i<=30;i++) console.error('error '+i); process.exitCode=42");
  assert.equal(result.status, 42);
  assert.equal(result.lines.length, 11);
  assert.equal(result.lines.at(-1), "error 10");
  assert.match(result.log, /error 30/);
});

test("spawn failure is reported with a nonzero status", t => {
  const result = run(t, join(dirname(script), "missing-quiet-test-command"));
  assert.equal(result.status, 127);
  assert.match(result.log, /ENOENT/);
});
