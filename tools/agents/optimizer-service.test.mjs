import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureOptimizerService } from "./optimizer-service.mjs";

const base = { uid: 501, home: "/h", platform: "darwin", exists: () => true };

test("a loaded service is left alone", () => {
  const calls = [];
  assert.equal(ensureOptimizerService({ ...base, run: (a) => calls.push(a[0]) }), "ok");
  assert.deepEqual(calls, ["print"]);
});

test("an unloaded service with a plist is bootstrapped again", () => {
  const calls = [];
  const run = (a) => { calls.push(a[0]); if (a[0] === "print") throw new Error("Could not find service"); };
  assert.equal(ensureOptimizerService({ ...base, run }), "bootstrapped");
  assert.deepEqual(calls, ["print", "bootstrap"]);
});

test("failed bootstrap is flagged down, a missing plist is flagged missing", () => {
  const fail = () => { throw new Error("x"); };
  assert.equal(ensureOptimizerService({ ...base, run: fail }), "down");
  assert.equal(ensureOptimizerService({ ...base, run: fail, exists: () => false }), "missing");
  assert.equal(ensureOptimizerService({ ...base, run: fail, platform: "linux" }), "skipped");
});
