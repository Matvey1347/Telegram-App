import assert from "node:assert/strict";
import { test } from "node:test";
import { BUDGET, runStart, staleThreads } from "./thread-budget.mjs";

const now = Date.parse("2026-12-14T22:00:00Z");
const ago = (min) => new Date(now - min * 60_000).toISOString();
const th = (extra) => ({ id: "t", title: "R1 · x", status: "running", createdAt: ago(120), prs: [], ...extra });

test("an old thread with no PR activity for 45 minutes is stopped", () => {
  const out = staleThreads({ threads: [th({})], prs: new Map(), now });
  assert.equal(out.length, 1);
  assert.equal(out[0].idleMin, 120);
});

test("a thread that keeps pushing or merging PRs is never stopped", () => {
  const prs = new Map([[1, { updatedAt: ago(200) }], [2, { updatedAt: ago(300), mergedAt: ago(10) }]]);
  assert.equal(staleThreads({ threads: [th({ prs: [1, 2] })], prs, now }).length, 0);
  const pushed = new Map([[3, { updatedAt: ago(5) }]]);
  assert.equal(staleThreads({ threads: [th({ prs: [3] })], prs: pushed, now }).length, 0);
});

test("waiting for CI is progress; young, finished and coordinator threads are left alone", () => {
  const ci = new Map([[4, { updatedAt: ago(100), ciPending: true }]]);
  assert.equal(staleThreads({ threads: [th({ prs: [4] })], prs: ci, now }).length, 0);
  assert.equal(staleThreads({ threads: [th({ createdAt: ago(BUDGET.maxAgeMs / 60_000 - 1) })], prs: new Map(), now }).length, 0);
  assert.equal(staleThreads({ threads: [th({ status: "completed" })], prs: new Map(), now }).length, 0);
  assert.equal(staleThreads({ threads: [th({ title: "Координатор" })], prs: new Map(), now }).length, 0);
  const stale = new Map([[5, { updatedAt: ago(60) }]]);
  assert.equal(staleThreads({ threads: [th({ prs: [5] })], prs: stale, now }).length, 1, "last push 60 min ago is idle");
});

test("a resumed thread is timed from its latest run, not from its creation", () => {
  const seen = {};
  seen["stop:t"] = 1;
  const raw = { threadId: "t", createdAt: ago(600), latestRunId: "run:x:ordinal:4" };
  assert.equal(runStart(raw, seen, now), now, "unknown later run starts now");
  assert.equal(runStart(raw, seen, now + 60_000), now, "the same run keeps its start");
  assert.equal(staleThreads({ threads: [th({ createdAt: raw.createdAt, startedAt: now })], prs: new Map(), now }).length, 0);
  assert.equal(seen["stop:t"], 1);
  assert.equal(runStart({ ...raw, latestRunId: "run:x:ordinal:5" }, seen, now + 120_000), now + 120_000);
  assert.equal(seen["stop:t"], undefined, "a new run can be stopped again");
  assert.equal(runStart({ threadId: "u", createdAt: ago(120), latestRunId: "run:y:ordinal:1" }, {}, now), Date.parse(ago(120)));
});
