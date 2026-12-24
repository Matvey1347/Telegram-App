import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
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

test("only the newest snapshot is stored and built, so storage does not grow", () => {
  const dir = mkdtempSync(join(tmpdir(), "snap-"));
  const tasks = [{ id: 1, title: "A", project: "nexeloq", stage: 1, status: "in_progress", links: "", depends: [], body: "" }];
  const at = (day, usd) => buildSnapshot({ tasks, state: { accounts: [], perTask: { 1: { usd } } }, now: new Date(`2026-12-${day}T10:00:00Z`) });
  const snapDir = join(dir, "snaps"), out = join(dir, "site");
  const published = saveSnapshot(at(10, 10), snapDir);
  buildSite({ snapDir, out });
  // A not yet published snapshot keeps the published one the digest still reads.
  const pending = saveSnapshot(at(11, 20), snapDir, { keep: [published] });
  assert.deepEqual(readdirSync(snapDir).sort(), [published, pending]);
  const latest = saveSnapshot(at(12, 25), snapDir);
  assert.deepEqual(readdirSync(snapDir), [latest]);
  const { snapshots } = buildSite({ snapDir, out });
  for (const asset of ["claude.svg", "codex.svg"]) {
    assert.match(readFileSync(join(out, "brand", asset), "utf8"), /^<svg/);
  }
  assert.equal(snapshots, 1);
  assert.deepEqual(readdirSync(join(out, "data")).sort(), [latest, "index.json"]);
  const index = JSON.parse(readFileSync(join(out, "data", "index.json"), "utf8"));
  assert.deepEqual(index.map((i) => i.usd), [25]);
  assert.equal(index[0].in_progress, 1);
});
