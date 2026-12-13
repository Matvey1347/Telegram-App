import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { normalizeModel, priceUsd } from "./pricing.mjs";
import { buildSite, buildSnapshot, saveSnapshot } from "./snapshot.mjs";

test("prices tokens per model and normalizes model ids", () => {
  assert.equal(normalizeModel("claude-opus-5-5[1m]"), "claude-opus-5-5");
  const usd = priceUsd("claude-opus-5-5", { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 });
  assert.ok(usd > 0);
  assert.equal(priceUsd("unknown-model-x", { input: 1000, output: 1000 }), 0);
});

test("snapshots accumulate into a site index with spend per snapshot", () => {
  const dir = mkdtempSync(join(tmpdir(), "snap-"));
  const tasks = [{ id: 1, title: "A", project: "nexeloq", stage: 1, status: "in_progress", links: "", depends: [], body: "" }];
  const s1 = buildSnapshot({ tasks, state: { accounts: [], perTask: { 1: { usd: 10 } } }, now: new Date("2026-12-10T10:00:00Z") });
  const s2 = buildSnapshot({ tasks, state: { accounts: [], perTask: { 1: { usd: 25 } } }, now: new Date("2026-12-11T10:00:00Z") });
  saveSnapshot(s1, join(dir, "snaps"));
  saveSnapshot(s2, join(dir, "snaps"));
  const { snapshots } = buildSite({ snapDir: join(dir, "snaps"), out: join(dir, "site") });
  for (const asset of ["claude.svg", "codex.svg"]) {
    assert.match(readFileSync(join(dir, "site", "brand", asset), "utf8"), /^<svg/);
  }
  assert.equal(snapshots, 2);
  const index = JSON.parse(readFileSync(join(dir, "site", "data", "index.json"), "utf8"));
  assert.deepEqual(index.map((i) => i.usd), [10, 25]);
  assert.equal(index[1].in_progress, 1);
});
