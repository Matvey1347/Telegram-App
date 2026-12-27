import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readUsageState, saveUsageState } from "./usage-collect.mjs";

const fresh = { id: "a", label: "A", weeklyPct: 40, fiveHourPct: 76, observedAt: "2026-12-27T20:00:00Z", quotaSource: "codex-app-server-read" };

test("a later write never replaces fresh quota numbers with older or missing ones", () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-merge-"));
  const read = () => readUsageState(join(dir, "usage-state.json")).accounts[0];
  const save = (account, at) => saveUsageState({ at, accounts: [account] }, dir);
  save(fresh, "2026-12-27T20:00:00Z");
  save({ id: "a", label: "B", weeklyPct: 0, observedAt: "2026-12-19T22:00:00Z", quotaSource: "owner-statement" }, "2026-12-27T20:05:00Z");
  assert.equal(read().fiveHourPct, 76);
  assert.equal(read().weeklyPct, 40);
  assert.equal(read().observedAt, fresh.observedAt);
  assert.equal(read().label, "B");
  save({ id: "a", label: "B", observedAt: "2026-12-27T20:06:00Z", error: "timeout" }, "2026-12-27T20:06:00Z");
  assert.equal(read().fiveHourPct, 76);
  assert.equal(read().error, undefined);
  save({ ...fresh, weeklyPct: 1, fiveHourPct: 2, observedAt: "2026-12-27T20:10:00Z" }, "2026-12-27T20:10:00Z");
  assert.equal(read().fiveHourPct, 2);
});
