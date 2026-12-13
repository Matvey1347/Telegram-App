import assert from "node:assert/strict";
import { test } from "node:test";
import { plan } from "./dispatch.mjs";

const t = (id, status, extra = {}) => ({ id, status, project: "nexeloq", title: `task ${id}`, depends: [], ...extra });

test("fills verify, finish, build and Groshly lanes without exceeding the total", () => {
  const tasks = [t(1, "accepting"), t(2, "accepting"), t(3, "accepting"), t(4, "accepting"), t(5, "in_progress"), t(6, "in_progress"), t(7, "in_progress"),
    t(8, "queued"), t(9, "queued", { depends: [99] }), t(10, "queued", { project: "groshly" }), t(11, "queued", { project: "groshly" }), t(12, "queued", { project: "groshly" })];
  const { launch } = plan({ tasks, threads: [], load: 1 });
  assert.ok(launch.length >= 8 && launch.length <= 12);
  assert.ok(launch.filter((l) => l.task.project === "groshly").length >= 2);
  assert.ok(!launch.some((l) => l.task.id === 9), "blocked task must not start");
  assert.ok(launch.filter((l) => l.lane === "verify").length <= 3 + 0);
});

test("skips tasks with a live thread or a recent launch, and stops under load", () => {
  const tasks = [t(1, "accepting"), t(2, "accepting"), t(3, "queued")];
  const threads = [{ title: "V1 · task 1", status: "running", settled: false }];
  const now = 10_000_000_000;
  const out = plan({ tasks, threads, now, state: { "verify:2": now - 1000 }, load: 1 }).launch.map((l) => l.task.id);
  assert.deepEqual(out, [3]);
  assert.equal(plan({ tasks, threads: [], load: 50 }).reason, "load");
});

test("stops on low free memory and after repeated attempts on the same task", () => {
  const tasks = [t(1, "accepting"), t(2, "queued")];
  assert.equal(plan({ tasks, threads: [], freeMemPct: 5 }).reason, "memory");
  const now = 10_000_000_000;
  const out = plan({ tasks, threads: [], now, state: { "n:verify:1": 3 } }).launch.map((l) => l.task.id);
  assert.deepEqual(out, [2]);
});
