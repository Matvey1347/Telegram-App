import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApiBuildStatus, readApiBuild, requestApiRestart, waitForApiBuild } from "./dev-api-build-status.mjs";

const statusFile = () => join(mkdtempSync(join(tmpdir(), "api-build-")), "status.json");
const lines = (status, ...output) => output.forEach((line) => status.line(line));

test("a build goes from building through failed with its errors to ready", () => {
  const file = statusFile();
  const status = createApiBuildStatus(file, "/w");
  const read = () => readApiBuild(file, "/w");
  status.watcherStarted();
  assert.equal(read().phase, "building");
  lines(status, "\x1b[1m\x1b[31mERROR\x1b[39m\x1b[22m in \x1b[1m./src/a.ts:13:3\x1b[22m", "\x1b[1mTS2305: no exported member 'X'.", "ERROR in ./src/b.ts", "webpack 5.1.0 compiled with \x1b[31m2 errors\x1b[39m in 5 ms");
  assert.deepEqual([read().phase, read().errors], ["failed", ["./src/a.ts:13:3 TS2305: no exported member 'X'.", "./src/b.ts"]]);
  lines(status, " Info  Webpack is building your sources...");
  assert.equal(read().phase, "building");
  assert.equal(read().errors.length, 2, "the last finished build still counts as failed");
  lines(status, "webpack 5.1.0 compiled successfully in 5 ms");
  assert.deepEqual([read().phase, read().errors], ["compiled", []]);
  status.settled("ready");
  assert.equal(read().phase, "ready");
});

test("a watcher that crashed after a failed build keeps the failure until a build succeeds, warnings included", () => {
  const file = statusFile();
  const status = createApiBuildStatus(file, "/w");
  status.watcherStarted();
  lines(status, "ERROR in ./src/b.ts", "webpack 5.1.0 compiled with 1 error and 1 warning in 5 ms");
  status.watcherStarted();
  assert.deepEqual([readApiBuild(file, "/w").phase, readApiBuild(file, "/w").errors], ["building", ["./src/b.ts"]]);
  lines(status, "webpack 5.1.0 compiled with 1 warning in 5 ms");
  assert.deepEqual([readApiBuild(file, "/w").phase, readApiBuild(file, "/w").errors], ["compiled", []]);
});

test("a stack that is being restarted meanwhile is waited for, a stopped one is an error", async () => {
  const file = statusFile();
  const options = { since: Date.now(), timeoutMs: 2_000, intervalMs: 5 };
  await assert.rejects(waitForApiBuild(file, "/w", { ...options, goneMs: 20 }), /остановился/u);
  const waiting = waitForApiBuild(file, "/w", options);
  const status = createApiBuildStatus(file, "/w");
  status.watcherStarted();
  lines(status, "webpack 5.1.0 compiled successfully in 5 ms");
  status.settled("ready");
  await waiting;
});

test("the readiness of an older build does not hide a newer failure", () => {
  const file = statusFile();
  const status = createApiBuildStatus(file, "/w");
  status.watcherStarted();
  lines(status, "webpack 5.1.0 compiled successfully in 5 ms", "ERROR in ./src/b.ts", "webpack 5.1.0 compiled with 1 error in 5 ms");
  status.settled("ready");
  assert.equal(readApiBuild(file, "/w").phase, "failed");
});

test("a build is confirmed only by a watcher started after the request", async () => {
  const file = statusFile();
  const status = createApiBuildStatus(file, "/w");
  status.watcherStarted();
  lines(status, "webpack 5.1.0 compiled successfully in 5 ms");
  status.settled("ready");
  const options = { since: Date.now() + 1, timeoutMs: 60, intervalMs: 5 };
  await assert.rejects(waitForApiBuild(file, "/w", options), /не закончилась/u);
  await waitForApiBuild(file, "/w", { ...options, since: 0 });
});

test("only the live process that wrote the status for this worktree is signalled", async (t) => {
  const file = statusFile();
  assert.equal(requestApiRestart(file, "/w"), null);
  createApiBuildStatus(file, "/w").watcherStarted();
  const stranger = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  t.after(() => stranger.kill("SIGKILL"));
  await new Promise((done) => stranger.once("spawn", done));
  const recorded = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(requestApiRestart(file, "/another"), null);
  // The recorded PID now belongs to a process with another start time.
  writeFileSync(file, JSON.stringify({ ...recorded, pid: stranger.pid, startedAt: "Thu Jan  1 00:00:00 1970" }));
  assert.equal(requestApiRestart(file, "/w"), null);
  assert.equal(stranger.exitCode ?? stranger.signalCode, null);
  writeFileSync(file, "{broken");
  assert.equal(readApiBuild(file, "/w"), null);
});
