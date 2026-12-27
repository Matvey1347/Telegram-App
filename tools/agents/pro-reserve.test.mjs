import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPolicy } from "./limits-policy.mjs";
import { routeCandidates } from "./delegate.mjs";

const now = new Date("2026-12-27T20:00:00Z");
const config = { codexInstanceAccounts: { pro: "owner" }, temporaryCodexPlus: { proInstance: "pro" },
  accounts: { owner: { minFreeWeeklyPct: 10 } } };
const check = (reading) => checkPolicy({ instance: "pro", family: "codex", config, now,
  usage: { accounts: reading ? [{ id: "owner", plan: "pro", observedAt: now.toISOString(), ...reading }] : [] } });

test("Pro keeps at least 15 percent and refuses an unknown or expired weekly quota", () => {
  assert.equal(check({ weeklyPct: 83, weeklyResetsAt: "2027-01-01T00:00:00Z" }), null);
  assert.match(check({ weeklyPct: 84, weeklyResetsAt: "2027-01-01T00:00:00Z" }), /резерв 15%/);
  assert.match(check(), /нет свеж/);
  assert.match(check({ weeklyPct: 1, weeklyResetsAt: "2026-12-27T19:00:00Z" }), /нет свеж/);
  assert.match(checkPolicy({ instance: "pro", family: "codex", now,
    config: { codexPlusOpen: true, codexInstanceAccounts: { pro: "owner" } }, usage: {} }), /нет свеж/);
});

test("Claude remains an eligible fallback when its pace is exceeded", () => {
  const pace = { allowedPct: 60, slackPct: 3, targetPct: 87, usedPct: 65 };
  for (const tier of ["standard", "review"])
    assert.ok(routeCandidates({ tier, author: "claude", pace }).some(c => c.family === "claude"));
});
