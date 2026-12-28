import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CODEX_READ_SOURCE } from "./codex-quota-read.mjs";
import { checkPolicy } from "./limits-policy.mjs";
import { claimAccountSlot, commandFor, guardPass, readHeartbeat } from "./quota-guard.mjs";

const BOGDAN = "d8b71154-7cd1-4bf7-8975-0e7b7dab0f46";
const DIMA = "ad6ed4dc-edbf-4d62-8ac1-37ff9dfd0f70";
const PRO = "acc-pro";
const config = {
  accounts: { [PRO]: { minFreeWeeklyPct: 15 }, [DIMA]: { ownerReserve: { weeklyPct: 30, fiveHourPct: 30 } } },
  codexInstanceAccounts: { codex_2: BOGDAN, codex_4: DIMA, codex_pro: PRO },
  codexPlusOpen: true,
};
const now = new Date("2026-12-27T20:00:00Z");
const future = "2027-01-01T00:00:00Z";
const live = (fiveHourPct, weeklyPct, extra = {}) => ({ quotaSource: CODEX_READ_SOURCE, plan: "plus",
  observedAt: now.toISOString(), fiveHourPct, fiveHourResetsAt: future, weeklyPct, weeklyResetsAt: future, ...extra });
const quotaGuard = { at: now.toISOString(), canInterrupt: true };
const check = (instance, reading, over = {}) => checkPolicy({ instance, family: "codex", config, now,
  usage: { codexQuotaReads: reading ? { [instance]: reading } : {}, quotaGuard }, ...over });

test("both protected accounts start only well below the reserve, in each window", () => {
  for (const id of ["codex_2", "codex_4"]) {
    assert.equal(check(id, live(50, 60)), null);
    assert.match(check(id, live(51, 0)), /5 ч/);
    assert.match(check(id, live(0, 61)), /недел/);
  }
});

test("without a fresh live reading of both windows a protected account is refused", () => {
  for (const reading of [null, live(0, 0, { error: "timeout" }), live(0, 0, { denied: true }),
    live(undefined, 0), live(0, undefined), live(0, 0, { quotaSource: "codex-session" }),
    live(0, 0, { observedAt: "2026-12-27T19:57:00Z" }), live(0, 0, { fiveHourResetsAt: "2026-12-27T19:00:00Z" })])
    assert.match(check("codex_2", reading), /нет свежего живого чтения/);
});

test("a missing or garbled reset time is not a live reading", () => {
  for (const window of ["fiveHour", "weekly"])
    for (const reset of [undefined, "", "soon"])
      assert.match(check("codex_2", live(0, 0, { [`${window}ResetsAt`]: reset })), /нет свежего живого чтения/);
});

test("a dead watchdog's heartbeat is ignored at once", () => {
  const dir = mkdtempSync(join(tmpdir(), "beat-"));
  const write = (pid) => writeFileSync(join(dir, "quota-guard.json"), JSON.stringify({ ...quotaGuard, pid }));
  write(process.pid);
  assert.equal(readHeartbeat(dir).canInterrupt, true);
  for (const pid of [2 ** 22 + 1, undefined]) {
    write(pid);
    assert.equal(readHeartbeat(dir), null);
  }
});

test("without a working watchdog a protected account is refused", () => {
  for (const guard of [undefined, { ...quotaGuard, canInterrupt: false }, { ...quotaGuard, at: "2026-12-27T19:50:00Z" }])
    assert.match(check("codex_4", live(0, 0), { usage: { codexQuotaReads: { codex_4: live(0, 0) }, quotaGuard: guard } }), /сторож/);
});

test("a config cannot lower the 30% reserve and aliases stay protected", () => {
  const lax = { ...config, accounts: { [DIMA]: { ownerReserve: { weeklyPct: 1, fiveHourPct: 1 } } },
    codexInstanceAccounts: { alias: DIMA, codex_4: DIMA } };
  assert.match(check("codex_4", live(51, 0), { config: lax }), /5 ч/);
  assert.match(check("alias", live(51, 0), { config: lax }), /5 ч/);
  assert.match(check("unmapped", live(0, 0)), /не сопоставлен/);
});

test("one account slot: a second claim waits, a dead holder is replaced", () => {
  const dir = mkdtempSync(join(tmpdir(), "slot-"));
  const first = claimAccountSlot(dir, DIMA);
  assert.ok(first);
  assert.equal(claimAccountSlot(dir, DIMA), null);
  assert.ok(claimAccountSlot(dir, BOGDAN));
  first();
  const again = claimAccountSlot(dir, DIMA);
  assert.ok(again);
  again();
  writeFileSync(join(dir, `quota-slot-${DIMA}.7`), JSON.stringify({ pid: 2 ** 22 + 1, at: new Date().toISOString() }));
  assert.ok(claimAccountSlot(dir, DIMA));
  assert.equal(claimAccountSlot(dir, DIMA), null);
  assert.equal(existsSync(join(dir, `quota-slot-${DIMA}.7`)), false);
});

const run = (instance, over = {}) => ({ runId: `run-${instance}`, threadId: `t-${instance}`, instance, status: "running", createdBy: "agent", ...over });
const runs = [run("codex_2"), run("codex_4"), run("codex_pro"), run("codex_2", { runId: "human", threadId: "h", createdBy: "user" }),
  run("codex_2", { runId: "held", threadId: "q", status: "queued" }), run("claudeAgent")];
async function pass(readings, { misses = {}, cfg = config } = {}) {
  const stopped = [];
  const report = await guardPass({ config: cfg, now, misses, read: async (instance) => readings[instance],
    runs: () => runs, interrupt: async (targets) => { stopped.push(...targets.map((t) => t.runId)); } });
  return { stopped: stopped.sort(), report };
}

test("zero reserve Pro is stopped only at full weekly usage", async () => {
  const cfg = { ...config, accounts: { ...config.accounts, [PRO]: { minFreeWeeklyPct: 0 } } };
  const readings = { codex_2: live(0, 0), codex_4: live(0, 0), codex_pro: live(0, 99, { plan: "pro" }) };
  assert.deepEqual((await pass(readings, { cfg })).stopped, []);
  assert.deepEqual((await pass({ ...readings, codex_pro: live(0, 100, { plan: "pro" }) }, { cfg })).stopped, ["run-codex_pro"]);
});

test("the watchdog interrupts agent runs of an account that nears its reserve", async () => {
  const calm = { codex_2: live(64, 0), codex_4: live(0, 64), codex_pro: live(undefined, 79) };
  assert.deepEqual((await pass(calm)).stopped, []);
  assert.deepEqual((await pass({ ...calm, codex_2: live(65, 0) })).stopped, ["held", "run-codex_2"]);
  assert.deepEqual((await pass({ ...calm, codex_4: live(0, 65) })).stopped, ["run-codex_4"]);
  assert.deepEqual((await pass({ ...calm, codex_pro: live(undefined, 80) })).stopped, ["run-codex_pro"]);
});

test("exempt threads are left alone", async () => {
  const cfg = { ...config, quotaGuard: { exemptThreads: ["t-codex_4"] } };
  assert.deepEqual((await pass({ codex_2: live(0, 0), codex_4: live(90, 0), codex_pro: live(0, 0) }, { cfg })).stopped, []);
});

test("three missed readings stop both protected and Pro agent runs", async () => {
  const misses = {};
  const blind = { codex_2: live(0, 0, { error: "timeout" }), codex_4: live(0, 0), codex_pro: live(0, 0, { error: "timeout" }) };
  assert.deepEqual((await pass(blind, { misses })).stopped, []);
  assert.deepEqual((await pass(blind, { misses })).stopped, []);
  assert.deepEqual((await pass(blind, { misses })).stopped, ["held", "run-codex_2", "run-codex_pro"]);
});

test("unknown plan keeps the Pro reserve", async () => {
  const cfg = { ...config, accounts: { ...config.accounts, [PRO]: { minFreeWeeklyPct: 5 } } };
  const readings = { codex_2: live(0, 0), codex_4: live(0, 0), codex_pro: live(0, 84, { plan: undefined }) };
  assert.deepEqual((await pass(readings, { cfg })).stopped, ["run-codex_pro"]);
});

test("the stop says how the reading failed", async () => {
  const misses = { [BOGDAN]: 2 };
  const { report } = await pass({ codex_2: live(0, 0, { error: "server_unavailable" }), codex_4: live(0, 0), codex_pro: live(0, 0) }, { misses });
  assert.equal(report.stopped[0].reason, "no live reading (server_unavailable)");
});

test("a high figure stops at once even when its reset time is unreadable", async () => {
  const readings = { codex_2: live(70, 0, { fiveHourResetsAt: undefined }), codex_4: live(0, 0), codex_pro: live(0, 0) };
  assert.deepEqual((await pass(readings)).stopped, ["held", "run-codex_2"]);
});

test("a queued run is cancelled, a started one interrupted with its queue held", () => {
  assert.equal(commandFor(run("codex_2", { status: "queued" })).type, "queued-run.cancel");
  const started = commandFor(run("codex_2"));
  assert.deepEqual([started.type, started.holdQueue], ["run.interrupt", true]);
});

test("a failed interrupt marks the watchdog unable to interrupt", async () => {
  const report = await guardPass({ config, now, misses: {}, read: async () => live(90, 90), runs: () => runs,
    interrupt: async () => { throw new Error("ws error"); } });
  assert.equal(report.canInterrupt, false);
});
