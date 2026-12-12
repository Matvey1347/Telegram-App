import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CHILD_SHUTDOWN_TIMEOUT_MS,
  RAILWAY_DRAINING_SECONDS,
} from "./shutdown-timing.mjs";

const railwayConfig = JSON.parse(readFileSync(new URL("../../railway.json", import.meta.url), "utf8"));
const supervisor = readFileSync(new URL("./start-railway.mjs", import.meta.url), "utf8");

test("children get 25 s after SIGTERM to finish an in-flight Telegram call", () => {
  assert.equal(CHILD_SHUTDOWN_TIMEOUT_MS, 25_000);
});

test("the supervisor force-kill deadline ends before Railway's draining window", () => {
  assert.equal(railwayConfig.deploy.drainingSeconds, RAILWAY_DRAINING_SECONDS);
  assert.ok(CHILD_SHUTDOWN_TIMEOUT_MS < RAILWAY_DRAINING_SECONDS * 1000);
});

test("stop() uses the shared timeout, not a hard-coded 10 s kill", () => {
  const stop = supervisor.slice(supervisor.indexOf("async function stop("));
  const body = stop.slice(0, stop.indexOf("const delay"));
  assert.match(body, /CHILD_SHUTDOWN_TIMEOUT_MS/);
  assert.doesNotMatch(body, /10_000/);
});
