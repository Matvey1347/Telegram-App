import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildSnapshot } from "./snapshot.mjs";
import { optimizationPlan } from "./digest-html.mjs";
import { CODEX_READ_SOURCE } from "./codex-quota-read.mjs";
import { checkPolicy, enabledProviderInstances, inEveningGuard, quotaWindowFresh, weeklyPace } from "./limits-policy.mjs";

test("weekly pace follows its anchor, then restarts from zero after reset", () => {
  const pace = { from: "2026-12-25T00:00:00Z", fromPct: 40, targetPct: 80, slackPct: 3 };
  const now = new Date("2026-12-28T12:00:00Z");
  const reading = { observedAt: now.toISOString(), weeklyPct: 65, weeklyResetsAt: "2027-01-01T00:00:00Z" };
  assert.equal(weeklyPace(pace, reading, now).allowedPct, 60);
  const next = new Date("2027-01-04T12:00:00Z");
  assert.equal(weeklyPace(pace, { ...reading, observedAt: next.toISOString(), weeklyResetsAt: "2027-01-08T00:00:00Z" }, next).allowedPct, 40);
  assert.equal(weeklyPace(pace, reading, new Date("2026-12-28T14:00:00Z")), null);
});

test("Claude's configured weekly reserve blocks every new launch", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  const config = { accounts: { claude: { minFreeWeeklyPct: 10 } } };
  const check = (weeklyPct) => checkPolicy({ family: "claude", config, now, usage: { accounts: [{ id: "claude", weeklyPct, observedAt: now.toISOString(), weeklyResetsAt: "2027-01-01T00:00:00Z" }] } });
  assert.equal(check(89), null);
  assert.match(check(90), /резерв 10%/);
});
import { attribute, buildAccounts, classifyCwd, codexSessions, collect, readT3Spend, saveUsageState } from "./usage-collect.mjs";
import { loadRates, resetRatesForTests } from "./pricing.mjs";

const DIMA = "acc-dima";
const OWNER = "acc-owner";
const config = {
  accounts: {
    claude: { minFreeWeeklyPct: 10 },
    [OWNER]: { label: "Pro", minFreeWeeklyPct: 10 },
    [DIMA]: { label: "Plus · Дмитрий", blocked: true, minFreeWeeklyPct: 20, evening: { from: "20:00", to: "22:00", minFreeFiveHourPct: 30 } },
  },
  codexInstanceAccounts: { codex_2: DIMA, codex_pro: OWNER },
};
const observedAt = new Date().toISOString();
const future = "2099-01-01T00:00:00Z";

test("a blocked account is never used, whatever its percentages", () => {
  const usage = { accounts: [{ id: DIMA, weeklyPct: 0, weeklyResetsAt: future }] };
  assert.match(checkPolicy({ instance: "codex_2", family: "codex", config, usage }), /не используется/);
});

test("weekly reserve stops new work at 90% and frees it after the reset", () => {
  const at = (pct, resets) => ({ accounts: [{ id: OWNER, observedAt, plan: "prolite", weeklyPct: pct, weeklyResetsAt: resets }] });
  assert.equal(checkPolicy({ instance: "codex_pro", family: "codex", config, usage: at(89, future) }), null);
  assert.match(checkPolicy({ instance: "codex_pro", family: "codex", config, usage: at(90, future) }), /резерв 10%/);
  assert.equal(checkPolicy({ instance: "codex_pro", family: "codex", config, usage: at(95, "2000-01-01T00:00:00Z") }), null);
  assert.match(checkPolicy({ instance: "claudeAgent", family: "claude", config, usage: { accounts: [{ id: "claude", observedAt, weeklyPct: 99, weeklyResetsAt: future }] } }), /резерв 10%/);
});


test("Claude respects its configured reserve and designated Pro retains its reserve", () => {
  const routing = { ...config, temporaryCodexPlus: { proInstance: "codex_pro" },
    accounts: { claude: { minFreeWeeklyPct: 30 }, [OWNER]: { minFreeWeeklyPct: 40 } } };
  const usage = (id, pct) => ({ accounts: [{ id, observedAt, plan: "pro", weeklyPct: pct, weeklyResetsAt: future }] });
  assert.match(checkPolicy({ instance: "claudeAgent", family: "claude", config: routing, usage: usage("claude", 99) }), /резерв 30%/);
  assert.equal(checkPolicy({ instance: "codex_pro", family: "codex", config: routing, usage: usage(OWNER, 89) }), null);
  assert.match(checkPolicy({ instance: "codex_pro", family: "codex", config: routing, usage: usage(OWNER, 90) }), /резерв 10%/);
});

test("evening reserve covers the 5-hour window that runs into 20:00-22:00", () => {
  const ev = config.accounts[DIMA].evening;
  const local = (h, m = 0) => new Date(2026, 11, 11, h, m);
  assert.equal(inEveningGuard(ev, local(14, 59)), false);
  assert.equal(inEveningGuard(ev, local(15, 0)), true);
  assert.equal(inEveningGuard(ev, local(21, 59)), true);
  assert.equal(inEveningGuard(ev, local(22, 0)), false);
  const unblocked = { ...config, accounts: { ...config.accounts, [DIMA]: { ...config.accounts[DIMA], blocked: false } } };
  const usage = { accounts: [{ id: DIMA, observedAt: local(20, 30).toISOString(), plan: "pro", weeklyPct: 50, weeklyResetsAt: future, fiveHourPct: 75, fiveHourResetsAt: future }] };
  assert.match(checkPolicy({ instance: "codex_2", family: "codex", config: unblocked, usage, now: local(20, 30) }), /вечерний резерв 30%/);
  assert.equal(checkPolicy({ instance: "codex_2", family: "codex", config: unblocked, usage: { accounts: [{ ...usage.accounts[0], observedAt: local(10, 0).toISOString() }] }, now: local(10, 0) }), null);
  assert.match(checkPolicy({ instance: "codex_2", family: "codex", config: unblocked, usage: { accounts: [{ id: DIMA, observedAt, plan: "pro", weeklyPct: 80, weeklyResetsAt: future }] } }), /резерв 20%/);
});

test("worktree folders map to tasks, reviews and PR numbers", () => {
  const wt = (name) => `/Users/x/.t3/worktrees/Telegram-App/${name}-0123456789abcdef`;
  const ids = new Set([1, 3, 10]);
  assert.deepEqual(classifyCwd(wt("r1-vp-time-move"), { taskIds: ids }), { task: 1, role: "impl" });
  assert.deepEqual(classifyCwd(wt("claude-review-r3e"), { taskIds: ids }), { task: 3, role: "review" });
  assert.deepEqual(classifyCwd(wt("rv-r100o-1796905056"), { taskIds: ids }), { task: 10, role: "review" });
  assert.deepEqual(classifyCwd(wt("rv-o27-1796957509"), { prToTask: { 27: 1 }, taskIds: ids }), { task: 1, role: "review" });
  assert.equal(classifyCwd("/Users/x/Documents/Telegram-App").role, "coordination");
  assert.equal(classifyCwd("/Users/x/Documents/Other").role, "other");
});

test("plan-<slug>-<id> and rv-<id><letter> worktrees belong to their task, not coordination", () => {
  const wt = (name) => `/Users/x/.t3/worktrees/Telegram-App/${name}-0123456789abcdef`;
  const ids = new Set([27, 34, 37, 90]);
  assert.deepEqual(classifyCwd(wt("plan-background-jobs-27"), { taskIds: ids }), { task: 27, role: "impl" });
  assert.deepEqual(classifyCwd(wt("rv-37a-1797026160"), { taskIds: ids }), { task: 37, role: "review" });
  assert.deepEqual(classifyCwd(wt("rv-34b-1797027095"), { taskIds: ids }), { task: 34, role: "review" });
  assert.deepEqual(classifyCwd(wt("rv-o27b-1796939909"), { prToTask: { 27: 1 }, taskIds: ids }), { task: 1, role: "review" });
  // unknown task id stays coordination
  assert.equal(classifyCwd(wt("plan-something-999"), { taskIds: ids }).task, null);
});

test("token spend is converted to weekly percent of its own account", () => {
  const wt = (name) => `/Users/x/.t3/worktrees/Telegram-App/${name}-0123456789abcdef`;
  const accounts = [{ id: OWNER, plan: "pro", weeklyPct: 40, weeklyResetsAt: "2026-12-15T00:00:00Z" }];
  const spend = [
    { provider: "codex", account: OWNER, cwd: wt("r1-a"), at: "2026-12-10T00:00:00Z", tokens: 10, weighted: 300 },
    { provider: "codex", account: OWNER, cwd: wt("rv-r1b"), at: "2026-12-10T00:00:00Z", tokens: 10, weighted: 100 },
    { provider: "codex", account: OWNER, cwd: "/Users/x/Documents/Telegram-App", at: "2026-12-10T00:00:00Z", tokens: 10, weighted: 400 },
    { provider: "codex", account: OWNER, cwd: wt("r1-a"), at: "2026-12-01T00:00:00Z", tokens: 10, weighted: 999 },
  ];
  const { perTask, coordination } = attribute({ accounts, spend, tasks: [{ id: 1, links: "" }] });
  assert.equal(perTask[1].codex, 20);
  assert.equal(perTask[1].review, 5);
  assert.equal(perTask[1].modelDetails.unknown.tokens, 30);
  assert.equal(coordination.codex, 20);
});

test("T3 reconciliation uses the 30-day window and preserves unpriced counts", () => {
  const home = mkdtempSync(join(tmpdir(), "t3-spend-"));
  const data = join(home, ".t3", "userdata");
  mkdirSync(data, { recursive: true });
  const untilDay = "2026-12-12";
  const summary = { untilDay, readAt: untilDay, buckets: [
    { provider: "codex", costUsd: 10, unpricedRecords: 2 },
    { provider: "codex", costUsd: 2.5, unpricedRecords: 1 },
    { provider: "claude", costUsd: 4 },
  ] };
  writeFileSync(join(data, "usage-summary-cache-v1.json"), JSON.stringify({ entries: [
    { summary: { ...summary, sinceDay: "2026-12-06" } },
    { summary: { ...summary, sinceDay: "2026-11-13" } },
  ] }));
  assert.deepEqual(readT3Spend(home)?.byProvider, {
    codex: { usd: 12.5, unpricedRecords: 3 },
    claude: { usd: 4, unpricedRecords: 0 },
  });
});

const writeT3Cache = (summaries) => {
  const home = mkdtempSync(join(tmpdir(), "t3-spend-"));
  mkdirSync(join(home, ".t3", "userdata"), { recursive: true });
  writeFileSync(join(home, ".t3", "userdata", "usage-summary-cache-v1.json"), JSON.stringify({ entries: summaries.map((summary) => ({ summary })) }));
  return home;
};
const bucket = (day, costUsd, provider = "codex", unpricedRecords = 0) => ({ day, provider, costUsd, unpricedRecords });

test("T3 reconciliation cuts a fresh 90-day report to the last 30 dated days", () => {
  const home = writeT3Cache([{
    sinceDay: "2026-09-16", untilDay: "2026-12-14", readAt: "2026-12-14T10:00:00Z", timeZone: "Europe/Warsaw",
    buckets: [bucket("2026-11-14", 1000), bucket("2026-11-15", 3, "codex", 1), bucket("2026-12-14", 4, "claude"), bucket("2026-12-15", 500)],
  }]);
  assert.deepEqual(readT3Spend(home), {
    sinceDay: "2026-11-15", untilDay: "2026-12-14", readAt: "2026-12-14T10:00:00Z", timeZone: "Europe/Warsaw",
    byProvider: { codex: { usd: 3, unpricedRecords: 1 }, claude: { usd: 4, unpricedRecords: 0 } },
  });
});

test("T3 reconciliation rejects short and undated broader windows and prefers the freshest usable report", () => {
  const dated = (sinceDay, untilDay, readAt, usd) => ({ sinceDay, untilDay, readAt, buckets: [bucket(untilDay, usd)] });
  assert.equal(readT3Spend(writeT3Cache([dated("2026-12-06", "2026-12-14", "2026-12-14T00:00:00Z", 1)])), null);
  assert.equal(readT3Spend(writeT3Cache([{ ...dated("2026-09-16", "2026-12-14", "2026-12-14T00:00:00Z", 1), buckets: [{ provider: "codex", costUsd: 50 }] }])), null);
  const home = writeT3Cache([
    dated("2026-11-15", "2026-12-14", "2026-12-14T08:00:00Z", 1),
    dated("2026-09-16", "2026-12-14", "2026-12-14T09:00:00Z", 2),
    dated("2026-12-06", "2026-12-14", "2026-12-14T10:00:00Z", 99),
  ]);
  const spend = readT3Spend(home);
  assert.equal(spend.readAt, "2026-12-14T09:00:00Z");
  assert.equal(spend.byProvider.codex.usd, 2);
  assert.equal("timeZone" in spend, false);
});

test("collect reads Claude and Codex limits from local logs", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-"));
  const logs = join(home, ".t3", "userdata", "logs", "provider");
  mkdirSync(logs, { recursive: true });
  const ev = (at, util) => `[${at}] NTIVE: ${JSON.stringify({ event: { payload: { type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.2, resetsAt: 4102444800 }, seven_day: { utilization: util, resetsAt: 4102444800 } } } } } })}`;
  writeFileSync(join(logs, "events.thread-a.log"), [ev("2026-12-11T10:00:00Z", 0.5), ev("2026-12-11T12:00:00Z", 0.42)].join("\n"));
  const day = join(home, ".codex", "sessions", "2026", "12", "11");
  mkdirSync(day, { recursive: true });
  const lines = [
    { type: "session_meta", timestamp: "2026-12-11T09:00:00Z", payload: { creator_account_id: OWNER, cwd: "/w/.t3/worktrees/Telegram-App/r1-x-0123456789abcdef", timestamp: "2026-12-11T09:00:00Z" } },
    { type: "event_msg", timestamp: "2026-12-11T09:05:00Z", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 0 } }, rate_limits: { plan_type: "pro", primary: { used_percent: 12, window_minutes: 10080, resets_at: 4102444800 } } } },
  ];
  writeFileSync(join(day, "rollout-a.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n"));
  const anonymous = [
    { type: "session_meta", timestamp: "2026-12-11T09:00:00Z", payload: { cwd: "/w/Telegram-App" } },
    { type: "turn_context", payload: { model: "gpt-6.2-sol" } },
    { ...lines[1], timestamp: "2026-12-11T12:00:00Z", payload: { ...lines[1].payload, info: { total_token_usage: { input_tokens: 1000000, cached_input_tokens: 0, output_tokens: 0 } } } },
  ];
  writeFileSync(join(day, "rollout-without-account.jsonl"), anonymous.map((l) => JSON.stringify(l)).join("\n"));
  const state = collect({ home, config, now: Date.parse("2026-12-11T13:00:00Z") });
  const claude = state.accounts.find((a) => a.id === "claude");
  assert.equal(claude.weeklyPct, 42);
  assert.equal(claude.fiveHourPct, 20);
  const pro = state.accounts.find((a) => a.id === OWNER);
  assert.equal(pro.weeklyPct, 12);
  assert.equal(pro.plan, "pro");
  assert.equal(state.coordination.tokens, 1000000);
  assert.ok(state.coordination.usdCodex > 0);
  assert.equal(state.coordination.codex, 0);
  assert.equal(state.accounts.find((a) => a.id === DIMA).blocked, true);
});

test("collect includes archived sessions once when a copy remains active", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-archive-"));
  const active = join(home, ".codex", "sessions");
  const archive = join(home, ".codex", "archived_sessions");
  mkdirSync(active, { recursive: true });
  mkdirSync(archive, { recursive: true });
  const session = (id, tokens) => [
    { type: "session_meta", timestamp: "2026-12-11T09:00:00Z", payload: { id, cwd: "/w/Telegram-App" } },
    { type: "turn_context", payload: { model: "gpt-6.2-sol" } },
    { type: "event_msg", timestamp: "2026-12-11T09:05:00Z", payload: { type: "token_count", info: { total_token_usage: { input_tokens: tokens, cached_input_tokens: 0, output_tokens: 0 } } } },
  ].map(JSON.stringify).join("\n");
  const shared = session("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", 1000);
  writeFileSync(join(active, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), shared);
  writeFileSync(join(archive, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), shared);
  writeFileSync(join(archive, "rollout-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jsonl"), session("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", 2000));
  const result = collect({ home, config, now: Date.parse("2026-12-11T13:00:00Z") });
  assert.equal(result.coordination.tokens, 3000);
});

test("daily session spend survives a missing journal without being counted twice", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-retained-"));
  const dir = join(home, ".codex", "sessions");
  const stateDir = join(home, ".config", "nexeloq-agents");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl");
  const timestamp = "2026-12-11T09:00:00Z";
  const lines = [
    { type: "session_meta", timestamp, payload: { id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", cwd: "/w/Telegram-App", timestamp } },
    { type: "turn_context", timestamp, payload: { model: "gpt-6.2-sol" } },
    { type: "event_msg", timestamp, payload: { type: "token_count", info: { last_token_usage: { input_tokens: 1000000, cached_input_tokens: 0, output_tokens: 0 }, total_token_usage: { input_tokens: 1000000, cached_input_tokens: 0, output_tokens: 0, total_tokens: 1000000 } } } },
  ];
  writeFileSync(file, lines.map(JSON.stringify).join("\n"));
  const options = { home, config, now: Date.parse("2026-12-12T00:00:00Z") };
  const first = collect(options);
  assert.equal(first.dailySpend.reduce((sum, row) => sum + row.tokens, 0), 1000000);
  saveUsageState(first, stateDir);
  assert.equal(collect(options).dailySpend.reduce((sum, row) => sum + row.tokens, 0), 1000000);
  const shortPass = collect({ ...options, now: Date.parse("2026-12-20T00:00:00Z"), base: { ...first, at: "2026-12-20T00:00:00Z" } });
  assert.equal(shortPass.dailySpend.reduce((sum, row) => sum + row.tokens, 0), 1000000);
  rmSync(file);
  writeFileSync(join(stateDir, "usage-state.json"), "{broken");
  const retained = collect(options);
  assert.equal(retained.dailySpend.reduce((sum, row) => sum + row.tokens, 0), 1000000);
  assert.equal(retained.dailySpend[0].day, "2026-12-11");
  const second = { ...retained, dailySpend: [...retained.dailySpend, { ...retained.dailySpend[0], session: "second", tokens: 10 }] };
  saveUsageState(second, stateDir);
  saveUsageState(retained, stateDir);
  assert.equal(collect(options).dailySpend.reduce((sum, row) => sum + row.tokens, 0), 1000010);
});

test("a corrupted retained usage ledger is never replaced with an empty one", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-corrupt-"));
  const dir = join(home, ".config", "nexeloq-agents"); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "usage-daily.json"), "{broken");
  assert.throws(() => collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") }));
  assert.equal(readFileSync(join(dir, "usage-daily.json"), "utf8"), "{broken");
});

test("the 90-day reconciliation keeps unmatched T3 spend separate from known tasks", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-reconcile-"));
  const stateDir = join(home, ".config", "nexeloq-agents");
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, "usage-state.json"), JSON.stringify({ dailySpend: [
    { session: "a", day: "2026-12-10", model: "gpt-6.2-sol", provider: "codex", tokens: 100, usd: 4, task: 1, role: "impl" },
    { session: "b", day: "2026-12-11", model: "gpt-6.2-sol", provider: "codex", tokens: 200, usd: 3, task: null, role: "other" },
    { session: "c", day: "2026-12-11", model: "unpriced-example", provider: "codex", tokens: 70, usd: 0, task: null, role: "coordination", priceStatus: "unknown" },
  ] }));
  const t3 = join(home, ".t3", "userdata");
  mkdirSync(t3, { recursive: true });
  writeFileSync(join(t3, "usage-summary-cache-v1.json"), JSON.stringify({ entries: [{ summary: {
    sinceDay: "2026-09-14", untilDay: "2026-12-12", readAt: "2026-12-12T12:00:00Z", timeZone: "UTC",
    buckets: [{ day: "2026-12-10", model: "gpt-6.2-sol-20261201", provider: "codex", costUsd: 10 }],
  } }] }));
  const { reconciliation } = collect({ home, config, now: Date.parse("2026-12-12T13:00:00Z") });
  assert.equal(reconciliation.tasksUsd, 4);
  assert.equal(reconciliation.otherUsd, 3);
  assert.equal(reconciliation.missingUsd, 3);
  assert.equal(reconciliation.totalUsd, 10);
  assert.equal(reconciliation.models["unpriced-example"].priceStatus, "unknown");
  assert.equal(reconciliation.models["unpriced-example"].tokens, 70);
  assert.equal(reconciliation.byTask[1].usd, 4);
  const published = buildSnapshot({ tasks: [], state: { dailySpend: [{ session: "private-session-marker" }], reconciliation } });
  assert.doesNotMatch(JSON.stringify(published), /private-session-marker/);
});

test("unpriced repeated Codex token counts keep their tokens once on the T3 calendar day", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-unpriced-"));
  const dir = join(home, ".codex", "sessions");
  const t3 = join(home, ".t3", "userdata");
  mkdirSync(dir, { recursive: true }); mkdirSync(t3, { recursive: true });
  const timestamp = "2026-12-10T23:30:00Z";
  const tokenCount = { type: "event_msg", timestamp, payload: { type: "token_count", info: {
    last_token_usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 100 },
    total_token_usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 100, total_tokens: 1100 },
  } } };
  const lines = [{ type: "session_meta", timestamp, payload: { cwd: "/w/Telegram-App", timestamp } },
    { type: "turn_context", timestamp, payload: { model: "unknown-fixture-model" } }, tokenCount, tokenCount];
  writeFileSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), lines.map(JSON.stringify).join("\n"));
  writeFileSync(join(t3, "usage-summary-cache-v1.json"), JSON.stringify({ entries: [{ summary: {
    sinceDay: "2026-09-14", untilDay: "2026-12-12", readAt: timestamp, timeZone: "Europe/Warsaw",
    buckets: [{ day: "2026-12-11", model: "unknown-fixture-model", provider: "codex", costUsd: 0, unpricedTokens: 1100 }],
  } }] }));
  const state = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(state.dailySpend.length, 1);
  assert.equal(state.dailySpend[0].day, "2026-12-11");
  assert.equal(state.dailySpend[0].tokens, 1100);
  assert.equal(state.reconciliation.models["unknown-fixture-model"].priceStatus, "unknown");
  saveUsageState(state, join(home, ".config", "nexeloq-agents"));
  rmSync(join(t3, "usage-summary-cache-v1.json"));
  const withoutT3 = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(withoutT3.dailySpend.length, 1);
  assert.equal(withoutT3.dailySpend[0].day, "2026-12-11");
  assert.equal(withoutT3.dailySpend[0].tokens, 1100);
});

test("a same-day session with only cumulative usage still contributes to the period", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-cumulative-"));
  const dir = join(home, ".codex", "sessions"); mkdirSync(dir, { recursive: true });
  const timestamp = "2026-12-11T09:00:00Z";
  const lines = [{ type: "session_meta", timestamp, payload: { cwd: "/w/Telegram-App", timestamp } },
    { type: "turn_context", timestamp, payload: { model: "gpt-6.2-sol" } },
    { type: "event_msg", timestamp, payload: { type: "token_count", info: { total_token_usage: {
      input_tokens: 1000000, cached_input_tokens: 0, output_tokens: 0, total_tokens: 1000000,
    } } } }];
  writeFileSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), lines.map(JSON.stringify).join("\n"));
  const state = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(state.dailySpend[0].tokens, 1000000);
  assert.ok(state.dailySpend[0].usd > 0);
});

test("a collection without the task list preserves known review attribution", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-review-"));
  const dir = join(home, ".codex", "sessions"); mkdirSync(dir, { recursive: true });
  const timestamp = "2026-12-11T09:00:00Z";
  const lines = [{ type: "session_meta", timestamp, payload: { cwd: "/w/.t3/worktrees/Telegram-App/rv-o27-0123456789abcdef", timestamp } },
    { type: "turn_context", timestamp, payload: { model: "gpt-6.2-sol" } },
    { type: "event_msg", timestamp, payload: { type: "token_count", info: { last_token_usage: { input_tokens: 1000, output_tokens: 0 }, total_token_usage: { input_tokens: 1000, output_tokens: 0, total_tokens: 1000 } } } }];
  writeFileSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), lines.map(JSON.stringify).join("\n"));
  const options = { home, config, now: Date.parse("2026-12-12T00:00:00Z") };
  const first = collect({ ...options, tasks: [{ id: 1, links: "PR #27" }] });
  saveUsageState(first, join(home, ".config", "nexeloq-agents"));
  const next = collect(options);
  assert.equal(next.dailySpend[0].task, 1);
  assert.equal(next.dailySpend[0].role, "review");
});

test("Claude messages copied into another session file are counted once", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-claude-copy-"));
  const dir = join(home, ".claude", "projects", "project"); mkdirSync(dir, { recursive: true });
  const timestamp = "2026-12-11T09:00:00Z";
  const message = { type: "assistant", timestamp, cwd: "/w/Telegram-App", message: {
    id: "copied-message", model: "claude-opus-5-5", usage: { input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 10 },
  } };
  for (const name of ["session-a.jsonl", "session-b.jsonl"]) writeFileSync(join(dir, name), JSON.stringify(message));
  const state = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(state.coordination.tokens, 160);
  assert.equal(state.dailySpend.reduce((sum, row) => sum + row.tokens, 0), 160);
});

test("optimization plan pushes Claude when Codex is out", () => {
  const now = new Date("2026-12-13T00:00:00Z");
  const state = {
    accounts: [
      { id: "claude", provider: "claude", observedAt: now.toISOString(), weeklyPct: 5, weeklyResetsAt: "2026-12-15T00:00:00Z" },
      { id: OWNER, provider: "codex", weeklyPct: 100, weeklyResetsAt: "2026-12-14T00:00:00Z", skippedUntil: "2026-12-14T00:00:00Z" },
    ],
    perTask: { 1: { claude: 0, codex: 12, review: 9 } },
  };
  const plan = optimizationPlan({ tasks: [{ id: 1, title: "VP", estimate: 4 }], state, now });
  assert.ok(plan.some((p) => /Claude Max недоиспользован/.test(p)));
  assert.ok(plan.some((p) => /резерв Codex не подтверждён/.test(p)));
  assert.ok(plan.some((p) => /#1 VP: потрачено 12 п.п. при оценке 4, 75% ушло на ревью/.test(p)));
});

test("Fable stops at its own weekly cap while other Claude models continue", () => {
  const usage = { accounts: [{ id: "claude", observedAt, weeklyPct: 30, fableWeeklyPct: 46, fableWeeklyResetsAt: "2099-01-01T00:00:00Z" }] };
  assert.match(checkPolicy({ instance: "claudeAgent", family: "claude", model: "claude-fable-5-2", usage }), /Fable 46%/);
  assert.equal(checkPolicy({ instance: "claudeAgent", family: "claude", model: "claude-opus-5-5", usage }), null);
  const reset = { accounts: [{ ...usage.accounts[0], fableWeeklyResetsAt: "2000-01-01T00:00:00Z" }] };
  assert.equal(checkPolicy({ instance: "claudeAgent", family: "claude", model: "claude-fable-5-2", usage: reset }), null);
});

test("Plus order, account isolation, fresh quotas and Warsaw boundaries", () => {
  const grant = { bogdanInstance: "bogdan", plusInstance: "codex_2", proInstance: "codex_pro",
    accessConfirmed: true, bogdanAccessConfirmed: true };
  const routing = { ...config, temporaryCodexPlus: grant, accounts: { [DIMA]: { blocked: false } },
    codexInstanceAccounts: { ...config.codexInstanceAccounts, bogdan: "acc-bogdan", alias: DIMA } };
  const profile = { driver: "codex", enabled: true };
  const instances = (enabled) => enabledProviderInstances({ providerInstances: {
    alias: profile, codex_pro: profile, codex_2: { ...profile, enabled }, bogdan: profile,
  } }, routing).codex;
  assert.deepEqual(instances(false), ["bogdan", "codex_pro", "alias"]);
  assert.deepEqual(instances(true), ["bogdan", "codex_2", "codex_pro", "alias"]);
  const now = new Date("2026-12-13T23:59:59Z");
  const reading = {
    plan: "plus", quotaSource: CODEX_READ_SOURCE, observedAt: now.toISOString(),
    weeklyPct: 79, weeklyResetsAt: future, fiveHourPct: 49, fiveHourResetsAt: future,
  };
  const input = { instance: "codex_2", family: "codex", config: routing, now };
  const check = (windows, overrides = {}) => checkPolicy({
    ...input, usage: { codexQuotaReads: { codex_2: windows } }, ...overrides,
  });
  assert.equal(check(reading), null);
  const at = (date, used = 50) => check({ ...reading, fiveHourPct: used, observedAt: date }, { now: new Date(date) });
  assert.equal(at("2026-12-13T18:59:59Z"), null);
  assert.match(at("2026-12-13T19:00:00Z"), /резерв 50%/);
  assert.match(at("2026-12-14T00:59:59Z"), /резерв 50%/);
  assert.equal(at("2026-12-14T01:00:00Z", 99), null);
  assert.match(at("2026-12-14T01:00:00Z", 100), /исчерпан/);
  assert.equal(at("2026-12-14T20:59:59Z", 49), null);
  assert.match(at("2026-12-14T21:00:00Z", 49), /доступа/);
  assert.match(check(reading, { config: { ...routing, temporaryCodexPlus: { ...grant, accessConfirmed: false } } }), /доступа/);
  assert.match(check(reading, { usage: { codexQuotaReads: { bogdan: reading }, codexInstanceQuotas: { codex_2: reading } } }), /не подтверждён/);
  assert.match(check({ ...reading, error: "provider_error" }), /не подтверждён/);
  assert.match(check({ ...reading, weeklyPct: undefined }), /не подтверждён/);
  assert.match(check({ ...reading, observedAt: "2026-12-13T22:00:00Z" }), /не подтверждён/);
  assert.match(check({ ...reading, fiveHourResetsAt: now.toISOString() }), /не подтверждён/);
  assert.match(check({ ...reading, weeklyPct: 80 }), /резерв 20%/);
  const bogdan = (fiveHourPct, weeklyPct = 69) => checkPolicy({ ...input, instance: "bogdan",
    usage: { codexQuotaReads: { bogdan: { ...reading, fiveHourPct, weeklyPct } } } });
  assert.match(bogdan(80), /20% окна 5 ч/);
  assert.match(bogdan(79, 70), /недельный резерв 30%/);
  assert.equal(bogdan(79, 69), null);
  const bogdanCheck = (quota) => checkPolicy({ ...input, instance: "bogdan",
    usage: { codexQuotaReads: { bogdan: quota } } });
  assert.match(bogdanCheck({ ...reading, weeklyPct: 70, weeklyResetsAt: now.toISOString() }), /не подтверждён/);
  assert.equal(bogdanCheck({ ...reading, weeklyPct: 0, weeklyResetsAt: future }), null);
  assert.match(check(reading, { instance: "alias" }), /не используется/);
  assert.match(check(reading, { instance: "unmapped" }), /не используется/);
  assert.equal(check(reading, { instance: "codex_pro" }), null);
});

test("quota collection skips other Codex limit buckets and leaves omitted Claude windows unknown", () => {
  const home = mkdtempSync(join(tmpdir(), "quota-"));
  const logs = join(home, ".t3", "userdata", "logs", "provider");
  mkdirSync(logs, { recursive: true });
  const timestamp = (hour) => `2026-12-13T0${hour}:00:00Z`;
  const line = (hour, payload) => `[${timestamp(hour)}] ${JSON.stringify({
    providerSessionId: "provider-instance:codex_pro", event: { payload },
  })}`;
  const codex = (hour, limitId, windowDurationMins, usedPercent) => line(hour, {
    method: "account/rateLimits/updated",
    params: { rateLimits: { limitId, planType: "pro", primary: { windowDurationMins, usedPercent } } },
  });
  writeFileSync(join(logs, "events.test.log"), [
    codex(0, "codex", 10080, 31),
    codex(1, "premium", 10080, 99),
    codex(2, "codex", 1440, 99),
    line(3, { type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0 } } } }),
  ].join("\n"));
  const result = collect({ home, config });
  const [claude, pro, plus] = ["claude", OWNER, DIMA].map((id) => result.accounts.find((account) => account.id === id));
  assert.equal(claude.weeklyPct, undefined);
  assert.equal(claude.fiveHourPct, 0);
  assert.equal(claude.quotaState, "last_observation");
  assert.equal(pro.weeklyPct, 31);
  assert.equal(pro.quotaSource, "codex-t3-rate-limit-event");
  assert.equal(pro.observedAt, timestamp(0));
  assert.equal(plus.quotaState, "unknown");
  assert.equal(plus.weeklyPct, undefined);
});


test("effective reserves appear in collected accounts and stale windows are unknown", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  const routing = { ...config, temporaryCodexPlus: { proInstance: "codex_pro" },
    accounts: { claude: { minFreeWeeklyPct: 40 }, [OWNER]: { minFreeWeeklyPct: 50 } } };
  const reading = { observedAt: now.toISOString(), weeklyPct: 90, weeklyResetsAt: "2026-12-13T13:00:00Z" };
  const accounts = buildAccounts({ config: routing, now, t3: { claude: reading, codexByInstance: { codex_pro: { ...reading, plan: "pro" } } }, codex: { accounts: {} } });
  assert.equal(accounts.find(a => a.id === "claude").minFreeWeeklyPct, 40);
  assert.equal(accounts.find(a => a.id === OWNER).minFreeWeeklyPct, 10);
  const snapshot = buildSnapshot({ tasks: [], state: { accounts }, now });
  assert.equal(snapshot.accounts[0].minFreeWeeklyPct, 40);
  assert.equal(snapshot.accounts[1].minFreeWeeklyPct, 10);
  for (const id of ["claude", OWNER]) {
    const account = accounts.find(a => a.id === id);
    assert.equal(quotaWindowFresh(account, "weekly", now), true);
    assert.equal(quotaWindowFresh(account, "weekly", new Date("2026-12-13T13:00:00Z")), false);
    assert.equal(quotaWindowFresh({ ...account, observedAt: "2026-12-13T10:00:00Z" }, "weekly", now), false);
  }
  assert.match(checkPolicy({ instance: "codex_pro", family: "codex", config: routing, usage: { accounts }, now }), /резерв 10%/);
  assert.equal(checkPolicy({ instance: "codex_pro", family: "codex", config: routing, usage: { accounts }, now: new Date("2026-12-13T13:00:00Z") }), null);
});

test("failed or unusable direct reads do not hide a fresh Pro reserve observation", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  const routing = { ...config, temporaryCodexPlus: { proInstance: "codex_pro" } };
  const fresh = { plan: "pro", observedAt: "2026-12-13T11:55:00Z", weeklyPct: 95, weeklyResetsAt: "2026-12-14T12:00:00Z" };
  for (const source of ["live", "session"]) for (const direct of [
    { observedAt: now.toISOString(), error: "quota_unavailable" },
    { ...fresh, observedAt: "2026-12-13T10:00:00Z", weeklyPct: 5 },
    { observedAt: now.toISOString(), plan: "pro" },
  ]) {
    const accounts = buildAccounts({ config: routing, now,
      t3: { claude: {}, codexByInstance: source === "live" ? { codex_pro: fresh } : {} },
      codex: { accounts: source === "session" ? { [OWNER]: fresh } : {} },
      codexQuotaReads: { codex_pro: direct } });
    const account = accounts.find((a) => a.id === OWNER);
    assert.equal(account.weeklyPct, 95);
    assert.equal(account.observedAt, fresh.observedAt);
    assert.equal(account.error, undefined);
    assert.match(checkPolicy({ instance: "codex_pro", family: "codex", config: routing, usage: { accounts }, now }), /резерв 10%/);
  }
});

test("a fresh Pro weekly reserve blocks even when the provider reports no reset", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  const routing = { ...config, temporaryCodexPlus: { proInstance: "codex_pro" } };
  const observation = (fields) => ({ plan: "pro", observedAt: "2026-12-13T11:55:00Z", ...fields });
  const block = (readings) => checkPolicy({ instance: "codex_pro", family: "codex", config: routing, now,
    usage: { accounts: buildAccounts({ config: routing, now, t3: { claude: {}, codexByInstance: { codex_pro: readings[0] } },
      codex: { accounts: {} }, codexQuotaReads: { codex_pro: readings[1] ?? {} } }) } });
  assert.match(block([observation({ weeklyPct: 95 })]), /неделя 95%, резерв 10%/);
  assert.equal(block([observation({ weeklyPct: 89 })]), null);
  assert.equal(checkPolicy({ instance: "claudeAgent", family: "claude", config: routing, now,
    usage: { accounts: [{ id: "claude", observedAt: "2026-12-13T11:55:00Z", weeklyPct: 100 }] } }), null);
});

test("fresh observations of one weekly window that disagree keep the reserve until a new window is proven", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  const routing = { ...config, temporaryCodexPlus: { proInstance: "codex_pro" } };
  const reset = "2026-12-14T12:00:00Z";
  const live = { plan: "pro", observedAt: "2026-12-13T11:55:00Z", weeklyPct: 95, weeklyResetsAt: reset };
  const session = (fields) => ({ plan: "pro", observedAt: "2026-12-13T11:58:00Z", ...fields });
  const verdict = (accountsFrom) => checkPolicy({ instance: "codex_pro", family: "codex", config: routing, now,
    usage: { accounts: buildAccounts({ config: routing, now, t3: { claude: {}, codexByInstance: { codex_pro: live } },
      codex: { accounts: { [OWNER]: accountsFrom } } }) } });
  assert.match(verdict(session({ weeklyPct: 20, weeklyResetsAt: reset })), /неделя 95%, резерв 10%/);
  assert.match(verdict(session({ weeklyPct: 20 })), /неделя 95%, резерв 10%/);
  assert.equal(verdict(session({ weeklyPct: 20, weeklyResetsAt: "2026-12-21T12:00:00Z" })), null);
});

test("a reset that has already passed does not block, even when the observation is fresh", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  const routing = { ...config, temporaryCodexPlus: { proInstance: "codex_pro" } };
  const expired = { plan: "pro", observedAt: "2026-12-13T11:55:00Z", weeklyPct: 95, weeklyResetsAt: "2026-12-13T11:59:00Z" };
  const accounts = buildAccounts({ config: routing, now, t3: { claude: {}, codexByInstance: { codex_pro: expired } }, codex: { accounts: {} } });
  assert.equal(checkPolicy({ instance: "codex_pro", family: "codex", config: routing, now, usage: { accounts } }), null);
});

test("Codex session cost applies long-context and priority tiers per request", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-tier-"));
  const day = join(home, "2026", "12", "11");
  mkdirSync(day, { recursive: true });
  const rateFile = join(home, "rates.json");
  writeFileSync(rateFile, JSON.stringify({ document: { "tier-model": {
    input_cost_per_token: 1, output_cost_per_token: 10, cache_read_input_token_cost: 0.1,
    input_cost_per_token_priority: 2, output_cost_per_token_priority: 20, cache_read_input_token_cost_priority: 0.2,
    input_cost_per_token_above_272k_tokens_priority: 4, output_cost_per_token_above_272k_tokens_priority: 30, cache_read_input_token_cost_above_272k_tokens_priority: 0.4,
  } } }));
  resetRatesForTests();
  loadRates(rateFile);
  const usage = (totalInput, totalOutput, input, output) => ({
    type: "event_msg", timestamp: "2026-12-11T09:05:00Z",
    payload: { type: "token_count", info: {
      total_token_usage: { total_tokens: totalInput + totalOutput, input_tokens: totalInput, output_tokens: totalOutput },
      ...(input == null ? {} : { last_token_usage: { input_tokens: input, output_tokens: output } }),
    } },
  });
  const start = cwd => [
    { type: "session_meta", timestamp: "2026-12-11T09:00:00Z", payload: { cwd } },
    { type: "event_msg", payload: { type: "thread_settings_applied", thread_settings: { model: "tier-model", service_tier: "priority" } } },
  ];
  const fixtures = {
    "/full": [usage(100, 1, 100, 1), usage(100, 1, 100, 1), usage(300100, 2, 300000, 1)],
    "/missing": [usage(100, 1), usage(200, 2, 100, 1)],
    "/late": [usage(300000, 1), usage(300000, 1, 300000, 1), usage(300000, 1, 300000, 1)],
  };
  for (const [cwd, events] of Object.entries(fixtures)) {
    const lines = [...start(cwd), ...events];
    writeFileSync(join(day, `rollout-${cwd.slice(1)}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n"));
  }
  try {
    const costs = Object.fromEntries(codexSessions(home, 0).spend.map(s => [s.cwd, s.usd]));
    assert.equal(costs["/full"], 220 + 1_200_030);
    assert.equal(costs["/missing"], 440);
    assert.equal(costs["/late"], 1_200_030);
  } finally {
    resetRatesForTests();
  }
});

test("manual quota from the usage page wins only while newer than automatic readings", async () => {
  const { withManualQuota } = await import("./usage-collect.mjs");
  const manual = { weeklyPct: 12, weeklyResetsAt: "2026-12-19T07:00:00.000Z", observedAt: "2026-12-13T13:00:00.000Z" };
  const stale = { weeklyPct: 73, fiveHourPct: 40, observedAt: "2026-12-07T22:00:00.000Z" };
  const fixed = withManualQuota(stale, manual);
  assert.equal(fixed.weeklyPct, 12);
  assert.equal(fixed.fiveHourPct, undefined);
  const fresh = { weeklyPct: 14, observedAt: "2026-12-13T14:00:00.000Z" };
  assert.equal(withManualQuota(fresh, manual), fresh);
});

test("codexPlusOpen lets Plus accounts run like any other account within their reserve", async () => {
  const { checkPolicy } = await import("./limits-policy.mjs");
  const config = { codexPlusOpen: true, codexInstanceAccounts: { codex_4: "plus1" }, accounts: { plus1: { label: "Plus", minFreeWeeklyPct: 5 } } };
  const now = new Date("2026-12-13T22:00:00Z");
  const usage = (weeklyPct) => ({ accounts: [{ id: "plus1", weeklyPct, weeklyResetsAt: "2026-12-20T00:00:00Z", observedAt: now.toISOString(), plan: "plus" }], codexInstanceQuotas: { codex_4: { plan: "plus" } } });
  assert.equal(checkPolicy({ family: "codex", instance: "codex_4", model: "gpt", usage: usage(20), config, now }), null);
  assert.match(checkPolicy({ family: "codex", instance: "codex_4", model: "gpt", usage: usage(97), config, now }) ?? "", /резерв/);
});

test("v<id>-verify-<tag> worktrees belong to the verified task, not coordination", () => {
  const wt = (name) => `/Users/x/.t3/worktrees/Telegram-App/${name}-0123456789abcdef`;
  const ids = new Set([5, 85]);
  assert.deepEqual(classifyCwd(wt("v85-verify-mxabc123"), { taskIds: ids }), { task: 85, role: "impl" });
  assert.deepEqual(classifyCwd(wt("v5-verify-mxabc123"), { taskIds: ids }), { task: 5, role: "impl" });
  assert.equal(classifyCwd(wt("v85-verify-o491"), { prToTask: { 491: 119 }, taskIds: new Set([85, 119]) }).task, 85);
  assert.equal(classifyCwd(wt("v999-verify-mxabc123"), { taskIds: ids }).role, "coordination");
});

test("rv-c<N>-<epoch> review worktrees belong to the PR's task, else to task N, not coordination", () => {
  const wt = (name) => `/Users/x/.t3/worktrees/Telegram-App/${name}-0123456789abcdef`;
  const ids = new Set([1, 27]);
  assert.deepEqual(classifyCwd(wt("rv-c34-1796938819"), { prToTask: { 34: 1 }, taskIds: ids }), { task: 1, role: "review" });
  assert.deepEqual(classifyCwd(wt("rv-c27-1796938819"), { taskIds: ids }), { task: 27, role: "review" });
  assert.equal(classifyCwd(wt("rv-c99-1796938819"), { taskIds: ids }).role, "coordination");
});

test("one Bogdan row: a configured account is not duplicated by the blocked placeholder", () => {
  const config = { accounts: { acc_b: { label: "Codex Plus · Богдан" } }, codexInstanceAccounts: { codex_2: "acc_b" } };
  const accounts = buildAccounts({ config, now: new Date(), t3: { claude: {}, codexByInstance: {} }, codex: { accounts: {} } });
  assert.equal(accounts.filter((a) => a.label === "Codex Plus · Богдан").length, 1);
});

test("the owner's weekly reserve applies when no instance is preferred (undefined is not the Pro route)", () => {
  const config = { accounts: { acc_p: { label: "Codex Pro", minFreeWeeklyPct: 15 } }, codexInstanceAccounts: { codex_p: "acc_p" } };
  const [, pro] = buildAccounts({ config, now: new Date(), t3: { claude: {}, codexByInstance: {} }, codex: { accounts: {} } });
  assert.equal(pro.minFreeWeeklyPct, 15);
});

test("sessions started in a worktree subfolder and review-pr<N> folders keep their task", () => {
  const wt = (name) => `/Users/x/.t3/worktrees/Telegram-App/${name}-0123456789abcdef`;
  const ids = new Set([27, 33, 37]);
  assert.deepEqual(classifyCwd(`${wt("rv-o33-1796938819")}/apps/api`, { prToTask: { 33: 27 }, taskIds: ids }), { task: 27, role: "review" });
  assert.deepEqual(classifyCwd(`${wt("r37-build")}/apps/api/src`, { taskIds: ids }), { task: 37, role: "impl" });
  assert.deepEqual(classifyCwd("/Users/x/.t3/worktrees/Telegram-App/review-pr37", { prToTask: { 37: 33 }, taskIds: ids }), { task: 33, role: "review" });
  assert.equal(classifyCwd("/Users/x/.t3/worktrees/Telegram-App/review-pr99", { prToTask: {}, taskIds: ids }).role, "coordination");
  assert.equal(classifyCwd(`${wt("t3-175dd312")}/apps/api`).role, "coordination");
});

test("fix-*/hotfix-* worktrees without a task id are development, not coordination", () => {
  const wt = (name) => `/Users/x/.t3/worktrees/Telegram-App/${name}-0123456789abcdef`;
  assert.deepEqual(classifyCwd(wt("hotfix-deal-currency-29")), { task: null, role: "unassigned-dev" });
  assert.deepEqual(classifyCwd(wt("fix-overdue-missing-pos")), { task: null, role: "unassigned-dev" });
  assert.equal(classifyCwd("/Users/x/.t3/worktrees/Other/hotfix-a-0123456789abcdef").role, "other");
  assert.equal(classifyCwd(wt("t3-175dd312")).role, "coordination");
  assert.equal(classifyCwd(wt("coordinator-next")).role, "coordination");
  const spend = [{ provider: "claude", account: "claude", cwd: wt("hotfix-x"), model: "m", tokens: 1, weighted: 1, usd: 5, at: "2026-12-01T00:00:00Z" }];
  const out = attribute({ accounts: [], spend, tasks: [] });
  assert.equal(out.unassignedDev.usd, 5);
  assert.equal(out.coordination.usd, 0);
});

test("anonymous t3-* threads whose first prompt is an executor task count as development", () => {
  const wt = (name) => `/Users/x/.t3/worktrees/Telegram-App/${name}-0123456789abcdef`;
  const ids = new Set([119, 250]);
  const impl = "[T3 Code: the agent in T3 thread \"mcp:f9b\" sent this message, not the user.] Act as the implementation sub-agent for this task.";
  const exec = "[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat.]\n\nТы исполнитель. Работай по AGENTS.md.\nЗАДАЧА:\n#250 Что-то";
  assert.deepEqual(classifyCwd(wt("t3-9ade14f4"), { prompt: impl }), { task: null, role: "unassigned-dev" });
  assert.deepEqual(classifyCwd(wt("t3-aaaa"), { prompt: exec, taskIds: ids }), { task: 250, role: "impl" });
  assert.equal(classifyCwd(wt("t3-4ab1617c"), { prompt: "Ты координатор. Прочти docs/agents/COORDINATOR_HANDOFF.md" }).role, "coordination");
  assert.equal(classifyCwd(wt("t3-bf9b21ae"), { prompt: "начинай" }).role, "coordination");
  assert.equal(classifyCwd("/Users/x/Documents/Telegram-App", { prompt: impl }).role, "coordination");
  const spend = [{ provider: "claude", account: "claude", cwd: wt("t3-9ade14f4"), prompt: impl, model: "m", tokens: 1, weighted: 1, usd: 7, at: "2026-12-01T00:00:00Z" }];
  const out = attribute({ accounts: [], spend, tasks: [] });
  assert.equal(out.unassignedDev.usd, 7);
  assert.equal(out.coordination.usd, 0);
});

test("a t3-* thread whose brief is a pasted task file belongs to that task, not to coordination", () => {
  const cwd = "/Users/x/.t3/worktrees/Telegram-App/t3-b1e58209-0123456789abcdef";
  const file = "---\nid: 9872\ntitle: \"ВП\"\nstatus: accepting\n---\nТекст";
  const taskIds = new Set([9872]);
  for (const prompt of [file, `[T3 Code: the agent in T3 thread "mcp:1" sent this message, not the user.]\n\n${file}`])
    assert.deepEqual(classifyCwd(cwd, { prompt, taskIds }), { task: 9872, role: "impl" });
  assert.equal(classifyCwd(cwd, { prompt: `Ты координатор. Пример задачи:\n${file}`, taskIds }).role, "coordination");
});

test("codex sessions keep the first real user prompt so executor t3-* threads are not coordinators", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-prompt-"));
  const day = join(home, "2026", "12", "17");
  mkdirSync(day, { recursive: true });
  const msg = (text) => ({ timestamp: "2026-12-17T10:00:01Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
  const lines = [
    { timestamp: "2026-12-17T10:00:00Z", type: "session_meta", payload: { cwd: "/Users/x/.t3/worktrees/Telegram-App/t3-aaaa-0123456789abcdef", timestamp: "2026-12-17T10:00:00Z" } },
    msg("# AGENTS.md instructions for /x"), msg("<environment_context>"), msg("Ты исполнитель. ЗАДАЧА:\n#5 x"),
    { timestamp: "2026-12-17T10:00:02Z", type: "event_msg", payload: { info: { total_token_usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 1, total_tokens: 11 } } } },
  ];
  writeFileSync(join(day, "rollout-a.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n"));
  const [s] = codexSessions(home, 0).spend;
  assert.match(s.prompt, /^Ты исполнитель/);
  assert.deepEqual(classifyCwd(s.cwd, { prompt: s.prompt }), { task: 5, role: "impl" });
});

// 9981: the dispatcher reads all transcripts once per pass; each launch only refreshes limits.
test("collect with a base reuses its spend and still sees limits reported after it", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-base-"));
  const day = join(home, ".codex", "sessions", "2026", "12", "11");
  mkdirSync(day, { recursive: true });
  const session = (name, id, at, used, tokens) => {
    const lines = [
      { type: "session_meta", timestamp: at, payload: { creator_account_id: id, cwd: "/w/.t3/worktrees/Telegram-App/r1-x-0123456789abcdef", timestamp: at } },
      { type: "event_msg", timestamp: at, payload: { type: "token_count", info: { total_token_usage: { input_tokens: tokens, cached_input_tokens: 0, output_tokens: 0 } }, rate_limits: { plan_type: "pro", primary: { used_percent: used, window_minutes: 10080, resets_at: 4102444800 } } } },
    ];
    writeFileSync(join(day, name), lines.map((l) => JSON.stringify(l)).join("\n"));
    utimesSync(join(day, name), new Date(at), new Date(at));
  };
  const tasks = [{ id: 1, links: "" }];
  const at = (iso) => Date.parse(iso);
  const pct = (state, id) => state.accounts.find((a) => a.id === id).weeklyPct;
  session("rollout-a.jsonl", OWNER, "2026-12-11T09:00:00Z", 12, 1000);
  session("rollout-b.jsonl", DIMA, "2026-12-11T09:00:00Z", 30, 500);
  const base = JSON.parse(JSON.stringify(collect({ home, config, tasks, now: at("2026-12-11T10:00:00Z") })));
  session("rollout-c.jsonl", OWNER, "2026-12-11T10:05:00Z", 97, 7000);
  const next = collect({ home, config, base, now: at("2026-12-11T10:06:00Z") });
  assert.equal(pct(next, OWNER), 97, "a limit reached during the pass is seen");
  assert.equal(pct(next, DIMA), 30, "older readings come from the base");
  assert.deepEqual(next.perTask, base.perTask);
  assert.deepEqual(next.accounts, collect({ home, config, tasks, now: at("2026-12-11T10:06:00Z") }).accounts, "same limits as a full read");
});

test("the last seven days are counted per request, apart from the whole history", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-recent-"));
  const now = Date.parse("2026-12-25T12:00:00Z");
  const [old, fresh] = ["2026-12-10T10:00:00Z", "2026-12-24T10:00:00Z"];
  const claude = join(home, ".claude", "projects", "p");
  const codex = join(home, ".codex", "sessions", "2026", "12", "10");
  for (const dir of [claude, codex]) mkdirSync(dir, { recursive: true });
  const request = (cwd, id, timestamp, input) => JSON.stringify({ type: "assistant", cwd, timestamp,
    message: { id, model: "claude-opus-5-6", usage: { input_tokens: input, output_tokens: 0 } } });
  const coord = "/w/Telegram-App";
  const worker = "/w/.t3/worktrees/Telegram-App/r1-x-0123456789abcdef";
  // One coordinator session spans both periods: only its fresh request is recent.
  writeFileSync(join(claude, "c.jsonl"), [request(coord, "1", old, 3_000_000), request(coord, "2", fresh, 1_000_000)].join("\n"));
  writeFileSync(join(claude, "w.jsonl"), request(worker, "3", fresh, 2_000_000));
  const turn = (timestamp, input, total) => ({ type: "event_msg", timestamp, payload: { type: "token_count", info: {
    total_token_usage: { input_tokens: total, cached_input_tokens: 0, output_tokens: 0, total_tokens: total },
    last_token_usage: { input_tokens: input, cached_input_tokens: 0, output_tokens: 0 } } } });
  writeFileSync(join(codex, "rollout-w.jsonl"), [
    { type: "session_meta", timestamp: old, payload: { cwd: worker, timestamp: old } },
    { type: "turn_context", payload: { model: "gpt-6.2-sol" } },
    turn(old, 200_000, 200_000), turn(fresh, 100_000, 300_000),
  ].map((l) => JSON.stringify(l)).join("\n"));
  const state = collect({ home, config, tasks: [{ id: 1, links: "" }], now });
  const { recent, coordination, perTask } = state;
  assert.equal(recent.days, 7);
  assert.ok(Math.abs(recent.coordUsd - coordination.usd / 4) < 0.02, JSON.stringify(recent));
  assert.ok(Math.abs(recent.devUsd - (perTask[1].usdClaude + perTask[1].usdCodex / 3)) < 0.02, JSON.stringify(recent));
  assert.deepEqual(collect({ home, config, base: state, now }).recent, recent, "a base keeps its spend");
});
