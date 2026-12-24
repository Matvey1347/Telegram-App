import assert from "node:assert/strict";
import { test } from "node:test";
import { decide } from "./tick.mjs";

const COORD = "mcp:92974e38-d445-451f-9378-f69fc84f524f";
const idle = [{ id: COORD, status: "completed" }];
const exec = (n) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, status: "running" }));

test("wakes the coordinator when the pipeline is idle and work is ready", () => {
  assert.deepEqual(decide({ threads: idle, queued: 5 }), { send: true, reason: "idle-pipeline", executors: 0 });
});

test("stays quiet when busy, throttled, saturated or out of work", () => {
  assert.equal(decide({ threads: [{ id: COORD, status: "running" }], queued: 5 }).reason, "coordinator-busy");
  assert.equal(decide({ threads: idle, queued: 5, now: 1000, lastTickAt: 900 }).reason, "too-soon");
  assert.equal(decide({ threads: [...idle, ...exec(4)], queued: 5 }).reason, "enough-executors");
  assert.equal(decide({ threads: idle, queued: 0 }).reason, "no-ready-work");
});
