import assert from "node:assert/strict";
import { test } from "node:test";
import { activityMap, stageHealth, summarizeHealth, taskHealth } from "./health.mjs";

const now = new Date("2026-12-15T12:00:00Z");
const spend = (claude, firstAt, lastAt) => ({ claude, codex: 0, firstAt, lastAt });
const task = (id, status, estimate, extra = {}) => ({ id, title: `T${id}`, status, estimate, stage: 1, body: "", ...extra });

test("flags 1.5x and 2x of estimate, in-norm tasks stay silent", () => {
  const tasks = [task(1, "in_progress", 2), task(2, "in_progress", 2), task(3, "in_progress", 2), task(4, "queued", 2)];
  const perTask = { 1: spend(3.5, "2026-12-15T10:00:00Z", "2026-12-15T11:00:00Z"), 2: spend(4.5, "2026-12-15T10:00:00Z", "2026-12-15T11:00:00Z"), 3: spend(2, "2026-12-15T10:00:00Z", "2026-12-15T11:00:00Z"), 4: spend(9, "2026-12-15T10:00:00Z", "2026-12-15T11:00:00Z") };
  const rows = taskHealth({ tasks, perTask, now });
  assert.deepEqual(rows.map((r) => [r.id, r.flags]), [[2, ["выше 2×"]], [1, ["выше 1.5×"]]]);
});

test("recently closed task is checked, long-closed one is not", () => {
  const tasks = [task(1, "done", 1), task(2, "done", 1)];
  const perTask = { 1: spend(3, "2026-12-13T00:00:00Z", "2026-12-14T00:00:00Z"), 2: spend(3, "2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z") };
  assert.deepEqual(taskHealth({ tasks, perTask, now }).map((r) => r.id), [1]);
});

test("stuck: spend kept growing 3h+ after the last commit, PR or status change", () => {
  const tasks = [task(1, "in_progress", 10), task(2, "in_progress", 10), task(3, "accepting", 10)];
  const perTask = { 1: spend(1, "2026-12-15T00:00:00Z", "2026-12-15T11:00:00Z"), 2: spend(1, "2026-12-15T00:00:00Z", "2026-12-15T11:00:00Z"), 3: spend(1, "2026-12-15T00:00:00Z", "2026-12-15T11:00:00Z") };
  const activity = new Map([[1, "2026-12-15T06:00:00Z"], [2, "2026-12-15T10:00:00Z"], [3, "2026-12-15T06:00:00Z"]]);
  const rows = taskHealth({ tasks, perTask, activity, now });
  assert.deepEqual(rows.map((r) => [r.id, r.flags, r.idleHours]), [[1, ["нет движения 5 ч при росте расхода"], 5]]);
});

test("without any activity the first spend is the baseline", () => {
  const rows = taskHealth({ tasks: [task(1, "in_progress", 10)], perTask: { 1: spend(1, "2026-12-15T01:00:00Z", "2026-12-15T09:00:00Z") }, now });
  assert.equal(rows[0].idleHours, 8);
});

test("confirmed overrun is marked, not hidden", () => {
  const tasks = [task(1, "in_progress", 1, { body: "Превышение подтверждено: критичная задача." })];
  const [r] = taskHealth({ tasks, perTask: { 1: spend(5, "2026-12-15T10:00:00Z", "2026-12-15T11:00:00Z") }, now });
  assert.equal(r.confirmed, true);
});

test("stage spend against the sum of estimates", () => {
  const tasks = [task(1, "done", 2), task(2, "queued", 3, { stage: 2 }), task(3, "in_progress", 2)];
  const stages = stageHealth(tasks, { 1: spend(3, null, null), 3: spend(2, null, null) });
  assert.deepEqual(stages, [{ stage: 1, spent: 5, estimate: 4, ratio: 1.3 }, { stage: 2, spent: 0, estimate: 3, ratio: 0 }]);
});

test("activityMap takes the latest of task-file commit and linked merged PR", () => {
  const tasks = [task(1, "in_progress", 1, { links: "PR #5, #7" }), task(2, "in_progress", 1)];
  const map = activityMap(tasks, { fileCommits: { 1: "2026-12-10T00:00:00Z" }, merges: [{ number: 7, date: "2026-12-12" }, { number: 9, date: "2026-12-14" }] });
  assert.equal(map.get(1), "2026-12-12T00:00:00.000Z");
  assert.equal(map.has(2), false);
  assert.equal(summarizeHealth({ tasks, perTask: {}, now }).lines.length, 0);
});

test("task closed today after a long silence is still checked (status change counts)", () => {
  const tasks = [task(1, "done", 1)];
  const perTask = { 1: spend(3, "2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z") };
  assert.equal(taskHealth({ tasks, perTask, now }).length, 0);
  const activity = new Map([[1, "2026-12-15T09:00:00Z"]]);
  assert.deepEqual(taskHealth({ tasks, perTask, activity, now }).map((r) => r.id), [1]);
});
