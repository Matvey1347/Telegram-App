import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildSnapshot } from "./snapshot.mjs";
import { collect, saveUsageState } from "./usage-collect.mjs";

const config = { accounts: {} };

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
  assert.equal(Object.hasOwn(JSON.parse(readFileSync(join(stateDir, "usage-state.json"), "utf8")), "dailySpend"), false);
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

test("a corrupted retained usage ledger is quarantined without blocking limits", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-corrupt-"));
  const dir = join(home, ".config", "nexeloq-agents"); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "usage-daily.json"), "{broken");
  const logs = join(home, ".t3", "userdata", "logs", "provider"); mkdirSync(logs, { recursive: true });
  const event = { event: { payload: { type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { seven_day: { utilization: 0.42, resetsAt: 4102444800 } } } } } };
  writeFileSync(join(logs, "events.fixture.log"), `[2026-12-11T12:00:00Z] NTIVE: ${JSON.stringify(event)}`);
  const state = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(state.accounts.find((account) => account.id === "claude").weeklyPct, 42);
  assert.match(state.reconciliationError, /истори.*неполн/i);
  const quarantine = readdirSync(dir).find((name) => name.startsWith("usage-daily.quarantine-"));
  assert.ok(quarantine);
  assert.equal(readFileSync(join(dir, quarantine), "utf8"), "{broken");
  writeFileSync(join(dir, "usage-daily.json"), "{broken-again");
  assert.doesNotThrow(() => saveUsageState(state, dir));
  assert.equal(JSON.parse(readFileSync(join(dir, "usage-state.json"), "utf8")).accounts.find((account) => account.id === "claude").weeklyPct, 42);
});

test("daily ledger recovers a dead owner but never takes a live owner's lock", () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-lock-"));
  const lock = join(dir, "usage-daily.lock"); mkdirSync(lock);
  const state = { at: "2026-12-12T00:00:00Z", accounts: [], dailySpend: [], dailyTimeZone: "UTC", dailyTimeZoneFinal: true };
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: 2147483647, createdAt: "2020-01-01T00:00:00Z" }));
  assert.doesNotThrow(() => saveUsageState(state, dir));
  mkdirSync(lock);
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, createdAt: "2020-01-01T00:00:00Z" }));
  assert.doesNotThrow(() => saveUsageState(state, dir));
  assert.ok(readFileSync(join(lock, "owner.json"), "utf8").includes(String(process.pid)));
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

test("the first usable T3 timezone rebuckets a preliminary collection", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-zone-"));
  const dir = join(home, ".codex", "sessions"), t3 = join(home, ".t3", "userdata");
  mkdirSync(dir, { recursive: true }); mkdirSync(t3, { recursive: true });
  const timestamp = "2026-12-10T23:30:00Z";
  const lines = [{ type: "session_meta", timestamp, payload: { cwd: "/w/Telegram-App", timestamp } },
    { type: "turn_context", timestamp, payload: { model: "gpt-6.2-sol" } },
    { type: "event_msg", timestamp, payload: { type: "token_count", info: { last_token_usage: { input_tokens: 1000, output_tokens: 0 }, total_token_usage: { input_tokens: 1000, output_tokens: 0, total_tokens: 1000 } } } }];
  writeFileSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), lines.map(JSON.stringify).join("\n"));
  const options = { home, config, now: Date.parse("2026-12-12T00:00:00Z") };
  const preliminary = collect(options); saveUsageState(preliminary, join(home, ".config", "nexeloq-agents"));
  writeFileSync(join(t3, "usage-summary-cache-v1.json"), JSON.stringify({ entries: [{ summary: {
    sinceDay: "2026-09-14", untilDay: "2026-12-12", readAt: timestamp, timeZone: "Europe/Warsaw", buckets: [{ day: "2026-12-11", model: "gpt-6.2-sol", provider: "codex", costUsd: 1 }],
  } }] }));
  const confirmed = collect(options);
  assert.equal(confirmed.dailySpend.length, 1);
  assert.equal(confirmed.dailySpend[0].day, "2026-12-11");
  assert.ok(confirmed.reconciliation);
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

test("multi-day cumulative usage is shown separately without an invented day or T3 residual", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-undated-"));
  const dir = join(home, ".codex", "sessions"), t3 = join(home, ".t3", "userdata");
  mkdirSync(dir, { recursive: true }); mkdirSync(t3, { recursive: true });
  const start = "2026-12-10T09:00:00Z", end = "2026-12-11T09:00:00Z";
  const lines = [{ type: "session_meta", timestamp: start, payload: { cwd: "/w/.t3/worktrees/Telegram-App/r1-x-0123456789abcdef", timestamp: start } },
    { type: "turn_context", timestamp: start, payload: { model: "gpt-6.2-sol" } },
    { type: "event_msg", timestamp: end, payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1000000, output_tokens: 0, total_tokens: 1000000 } } } }];
  writeFileSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), lines.map(JSON.stringify).join("\n"));
  writeFileSync(join(t3, "usage-summary-cache-v1.json"), JSON.stringify({ entries: [{ summary: {
    sinceDay: "2026-09-14", untilDay: "2026-12-12", readAt: end, timeZone: "UTC", buckets: [{ day: "2026-12-11", model: "gpt-6.2-sol", provider: "codex", costUsd: 10 }],
  } }] }));
  const result = collect({ home, config, tasks: [{ id: 1, links: "" }], now: Date.parse("2026-12-12T00:00:00Z") }).reconciliation;
  assert.equal(result.undated[0].task, 1);
  assert.equal(result.undated[0].tokens, 1000000);
  assert.equal(result.undated[0].day, null);
  assert.ok(result.undatedUsd > 0);
  assert.ok(result.missingUsd < 10);
  assert.ok(Math.abs(result.totalUsd - 10) < 0.00001);
  const first = collect({ home, config, tasks: [{ id: 1, links: "" }], now: Date.parse("2026-12-12T00:00:00Z") });
  const stateDir = join(home, ".config", "nexeloq-agents"); saveUsageState(first, stateDir);
  lines[2].payload.info.last_token_usage = { input_tokens: 1000000, output_tokens: 0 };
  writeFileSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), lines.map(JSON.stringify).join("\n"));
  const detailed = collect({ home, config, tasks: [{ id: 1, links: "" }], now: Date.parse("2026-12-12T01:00:00Z") });
  saveUsageState(detailed, stateDir);
  rmSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"));
  const retained = collect({ home, config, tasks: [{ id: 1, links: "" }], now: Date.parse("2026-12-12T02:00:00Z") });
  assert.equal(retained.dailySpend.reduce((sum, row) => sum + row.tokens, 0), 1000000);
});

test("an undated session crossing the T3 boundary leaves its period amount unknown", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-boundary-"));
  const dir = join(home, ".config", "nexeloq-agents"), t3 = join(home, ".t3", "userdata");
  mkdirSync(dir, { recursive: true }); mkdirSync(t3, { recursive: true });
  writeFileSync(join(dir, "usage-state.json"), JSON.stringify({ dailySpend: [{ session: "a", kind: "undated", day: null,
    fromDay: "2026-09-10", toDay: "2026-09-15", model: "gpt-6.2-sol", provider: "codex", tokens: 100, usd: 4, task: 1, role: "impl" }] }));
  writeFileSync(join(t3, "usage-summary-cache-v1.json"), JSON.stringify({ entries: [{ summary: { sinceDay: "2026-09-14", untilDay: "2026-12-12", readAt: "2026-12-12T12:00:00Z", timeZone: "UTC", buckets: [{ day: "2026-09-15", model: "gpt-6.2-sol", provider: "codex", costUsd: 10 }] } }] }));
  const { reconciliation } = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(reconciliation.incomplete, true);
  assert.equal(reconciliation.undated[0].certain, false);
  assert.equal(reconciliation.models["gpt-6.2-sol"].uncertain, true);
  assert.equal(reconciliation.missingUsd, 0);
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

test("a session with no working directory is unassigned rather than another project", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-unassigned-"));
  const dir = join(home, ".codex", "sessions"); mkdirSync(dir, { recursive: true });
  const timestamp = "2026-12-11T09:00:00Z";
  const lines = [{ type: "session_meta", timestamp, payload: { timestamp } },
    { type: "turn_context", timestamp, payload: { model: "gpt-6.2-sol" } },
    { type: "event_msg", timestamp, payload: { type: "token_count", info: { last_token_usage: { input_tokens: 1000, output_tokens: 0 }, total_token_usage: { input_tokens: 1000, output_tokens: 0, total_tokens: 1000 } } } }];
  writeFileSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), lines.map(JSON.stringify).join("\n"));
  const state = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(state.unassignedDev.tokens, 1000);
  assert.equal(state.otherProjects.tokens, 0);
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
  saveUsageState(state, join(home, ".config", "nexeloq-agents"));
  const second = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(second.dailySpend.reduce((sum, row) => sum + row.tokens, 0), 160);
  writeFileSync(join(dir, "0-copy.jsonl"), JSON.stringify(message));
  const withCopy = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(withCopy.dailySpend.reduce((sum, row) => sum + row.tokens, 0), 160);
});

test("Claude usage without a stable message identifier makes the reconciliation uncertain", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-unknown-identity-"));
  const dir = join(home, ".claude", "projects", "project"), t3 = join(home, ".t3", "userdata");
  mkdirSync(dir, { recursive: true }); mkdirSync(t3, { recursive: true });
  const timestamp = "2026-12-11T09:00:00Z";
  writeFileSync(join(dir, "session.jsonl"), JSON.stringify({ type: "assistant", timestamp, cwd: "/w/Telegram-App", message: { model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 10 } } }));
  writeFileSync(join(t3, "usage-summary-cache-v1.json"), JSON.stringify({ entries: [{ summary: { sinceDay: "2026-09-14", untilDay: "2026-12-12", readAt: timestamp, timeZone: "UTC", buckets: [{ day: "2026-12-11", model: "claude-opus-5-5", provider: "claude", costUsd: 1 }] } }] }));
  const { reconciliation } = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(reconciliation.incomplete, true);
  assert.equal(reconciliation.models["claude-opus-5-5"].uncertain, true);
  assert.equal(reconciliation.uncertainTokens, 110);
});
