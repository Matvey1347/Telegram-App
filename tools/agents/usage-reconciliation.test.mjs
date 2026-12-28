import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { loadRates, resetRatesForTests } from "./pricing.mjs";
import { buildSnapshot } from "./snapshot.mjs";
import { collect, saveUsageState } from "./usage-collect.mjs";

const config = { accounts: {} };

test("obsolete preliminary rows stop blocking reconciliation after they expire", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-preliminary-age-"));
  const dir = join(home, ".config", "nexeloq-agents"), t3 = join(home, ".t3", "userdata");
  mkdirSync(dir, { recursive: true }); mkdirSync(t3, { recursive: true });
  writeFileSync(join(dir, "usage-daily.json"), JSON.stringify({ timeZone: "UTC", confirmed: true, rows: [], preliminary: [
    { session: "old", day: "2026-01-01", model: "gpt-6.2-sol", tokens: 100, usd: 1 },
  ] }));
  writeFileSync(join(t3, "usage-summary-cache-v1.json"), JSON.stringify({ entries: [{ summary: {
    sinceDay: "2026-02-04", untilDay: "2026-05-04", readAt: "2026-05-04T12:00:00Z", timeZone: "UTC",
    buckets: [{ day: "2026-05-04", model: "gpt-6.2-sol", provider: "codex", costUsd: 1 }],
  } }] }));
  const options = { home, config, now: Date.parse("2026-05-04T13:00:00Z") };
  const state = collect(options);
  assert.equal(state.reconciliationError, null);
  saveUsageState(state, dir);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "usage-daily.json"))).preliminary, []);
});

test("saving prunes expired rows and unused session versions using the newest observation", () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-retention-"));
  const latest = "2026-12-12T00:00:00Z";
  const day = (offset) => new Date(Date.parse(latest) - offset * 86_400_000).toISOString().slice(0, 10);
  const row = (session, offset, extra = {}) => ({ session, day: day(offset), model: "m", tokens: 1, ...extra });
  writeFileSync(join(dir, "usage-daily.json"), JSON.stringify({ timeZone: "UTC", confirmed: true, observedAt: latest,
    rows: [row("expired", 122), row("recent", 120), row("undated-old", 0, { kind: "undated", toDay: day(122) }), row("undated-new", 0, { kind: "undated", toDay: day(120) })],
    sessionVersions: { expired: latest, recent: latest, "undated-old": latest, "undated-new": latest, observed: latest } }));
  saveUsageState({ at: "2026-12-10T00:00:00Z", accounts: [], dailySpend: [], observedSessions: ["observed"], dailyTimeZone: "UTC", dailyTimeZoneFinal: true }, dir);
  const ledger = JSON.parse(readFileSync(join(dir, "usage-daily.json"), "utf8"));
  assert.deepEqual(ledger.rows.map((entry) => entry.session).sort(), ["recent", "undated-new"]);
  assert.deepEqual(Object.keys(ledger.sessionVersions).sort(), ["observed", "recent", "undated-new"]);
});

test("a writer waits more than one second for a live lock and saves its row", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-wait-lock-"));
  const holderCode = `import { writeFileSync, renameSync } from "node:fs"; import { join } from "node:path";
    const dir = process.argv[1], file = join(dir, "usage-daily.lock.1"), temp = join(dir, "released.tmp");
    writeFileSync(file, JSON.stringify({ pid: process.pid })); process.stdout.write("ready\\n");
    setTimeout(() => { writeFileSync(temp, JSON.stringify({ pid: process.pid, released: true })); renameSync(temp, file); }, 1600);`;
  const writerCode = `import { saveUsageState } from ${JSON.stringify(new URL("./usage-collect.mjs", import.meta.url).href)};
    saveUsageState({ at: "2026-12-12T00:00:00Z", accounts: [], dailyTimeZone: "UTC", dailyTimeZoneFinal: true,
      dailySpend: [{ session: "waited", day: "2026-12-11", model: "m", tokens: 1 }] }, process.argv[1]);`;
  const holder = spawn(process.execPath, ["--input-type=module", "-e", holderCode, dir], { stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((resolve, reject) => { holder.stdout.once("data", resolve); holder.once("error", reject); });
  const writer = spawn(process.execPath, ["--input-type=module", "-e", writerCode, dir], { stdio: "ignore" });
  const [holderCodeResult, writerCodeResult] = await Promise.all([holder, writer].map((child) => new Promise((resolve, reject) => { child.once("exit", resolve); child.once("error", reject); })));
  assert.equal(holderCodeResult, 0); assert.equal(writerCodeResult, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, "usage-daily.json"), "utf8")).rows[0].session, "waited");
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
  const lock = join(dir, "usage-daily.lock.1");
  const state = { at: "2026-12-12T00:00:00Z", accounts: [], dailySpend: [], dailyTimeZone: "UTC", dailyTimeZoneFinal: true };
  writeFileSync(lock, JSON.stringify({ pid: 2147483647, createdAt: "2020-01-01T00:00:00Z" }));
  assert.doesNotThrow(() => saveUsageState(state, dir));
  const names = readdirSync(dir).filter((name) => /^usage-daily\.lock\.\d+$/.test(name));
  const last = Math.max(...names.map((name) => Number(name.split(".").at(-1))));
  assert.ok(last >= 2);
  const live = join(dir, `usage-daily.lock.${last + 1}`);
  writeFileSync(live, JSON.stringify({ pid: process.pid, createdAt: "2020-01-01T00:00:00Z" }));
  assert.doesNotThrow(() => saveUsageState(state, dir));
  assert.ok(readFileSync(live, "utf8").includes(String(process.pid)));
});

test("concurrent processes retain every independently saved usage row", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-concurrent-"));
  const moduleUrl = new URL("./usage-collect.mjs", import.meta.url).href;
  const code = `import { saveUsageState } from ${JSON.stringify(moduleUrl)};
    const [dir, id] = process.argv.slice(1);
    saveUsageState({ at: "2026-12-12T00:00:00Z", accounts: [], dailyTimeZone: "UTC", dailyTimeZoneFinal: true,
      dailySpend: [{ session: id, day: "2026-12-11", model: "m", tokens: 1 }] }, dir);`;
  await Promise.all(Array.from({ length: 6 }, (_, index) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", code, dir, String(index)], { stdio: "ignore" });
    child.on("error", reject); child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`child exited ${code}`)));
  })));
  const ledger = JSON.parse(readFileSync(join(dir, "usage-daily.json"), "utf8"));
  assert.equal(ledger.rows.length, 6);
});

test("an obsolete lock listing cannot displace a newer live owner", () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-late-lock-"));
  const moduleUrl = new URL("./usage-collect.mjs", import.meta.url).href;
  const code = `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
    import { join } from "node:path";
    const dir = process.argv[1], original = fs.linkSync; let once = false;
    fs.linkSync = (source, target) => { if (!once) { once = true; fs.writeFileSync(join(dir, "usage-daily.lock.2"), JSON.stringify({ pid: process.pid })); } return original(source, target); };
    syncBuiltinESMExports();
    const { saveUsageState } = await import(${JSON.stringify(moduleUrl)});
    saveUsageState({ at: "2026-12-12T00:00:00Z", accounts: [], dailyTimeZone: "UTC", dailyTimeZoneFinal: true, dailySpend: [] }, dir);
    if (fs.existsSync(join(dir, "usage-daily.json")) || !fs.existsSync(join(dir, "usage-daily.lock.2"))) process.exit(2);`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code, dir], { stdio: "ignore" });
  assert.equal(result.status, 0);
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

test("fully dated usage from before the collection window is not an undated remainder", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-older-turn-"));
  const dir = join(home, ".codex", "sessions"); mkdirSync(dir, { recursive: true });
  const old = "2026-01-01T10:00:00Z", recent = "2026-05-03T10:00:00Z";
  const count = (timestamp, total) => ({ type: "event_msg", timestamp, payload: { type: "token_count", info: {
    last_token_usage: { input_tokens: 1000, output_tokens: 0 }, total_token_usage: { input_tokens: total, output_tokens: 0, total_tokens: total },
  } } });
  const lines = [{ type: "session_meta", timestamp: old, payload: { timestamp: old, cwd: "/w/Telegram-App" } },
    { type: "turn_context", timestamp: old, payload: { model: "gpt-6.2-sol" } }, count(old, 1000), count(recent, 2000)];
  writeFileSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), lines.map(JSON.stringify).join("\n"));
  const state = collect({ home, config, now: Date.parse("2026-05-04T00:00:00Z") });
  assert.equal(state.dailySpend.reduce((sum, row) => sum + row.tokens, 0), 1000);
  assert.equal(state.dailySpend.some((row) => row.kind === "undated"), false);
});

test("the comparison excludes requests after the T3 read time even on the same day", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-cutoff-"));
  const dir = join(home, ".codex", "sessions"), t3 = join(home, ".t3", "userdata");
  mkdirSync(dir, { recursive: true }); mkdirSync(t3, { recursive: true });
  const start = "2026-12-11T09:00:00Z", after = "2026-12-11T11:00:00Z", cutoff = "2026-12-11T10:00:00Z";
  const count = (timestamp, total) => ({ type: "event_msg", timestamp, payload: { type: "token_count", info: {
    last_token_usage: { input_tokens: 1000, output_tokens: 0 }, total_token_usage: { input_tokens: total, output_tokens: 0, total_tokens: total },
  } } });
  const lines = [{ type: "session_meta", timestamp: start, payload: { timestamp: start, cwd: "/w/Telegram-App" } },
    { type: "turn_context", timestamp: start, payload: { model: "gpt-6.2-sol" } }, count(start, 1000), count(after, 2000)];
  writeFileSync(join(dir, "rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl"), lines.map(JSON.stringify).join("\n"));
  writeFileSync(join(t3, "usage-summary-cache-v1.json"), JSON.stringify({ entries: [{ summary: { sinceDay: "2026-09-14", untilDay: "2026-12-12", readAt: cutoff, timeZone: "UTC", buckets: [{ day: "2026-12-11", model: "gpt-6.2-sol", provider: "codex", costUsd: 1 }] } }] }));
  const state = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
  assert.equal(state.dailySpend.reduce((sum, row) => sum + row.tokens, 0), 2000);
  assert.equal(state.reconciliation.models["gpt-6.2-sol"].tokens, 1000);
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
  writeFileSync(join(dir, "0-copy.jsonl"), JSON.stringify({ ...message, requestId: "request-present-only-on-copy" }));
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

const DAY = 86_400_000;
const shift = (day, offset) => new Date(Date.parse(day) + offset * DAY).toISOString().slice(0, 10);
const t3Entry = (untilDay, days, readAt, extra = {}) => ({ summary: { sinceDay: shift(untilDay, 1 - days), untilDay, readAt, timeZone: "UTC",
  buckets: [{ day: untilDay, model: "claude-opus-5-6", provider: "claude", costUsd: 5 }], ...extra } });

test("a hourly cache write and a long Haiku request cost what T3 charges", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-hourly-cache-"));
  const dir = join(home, ".claude", "projects", "project"), t3 = join(home, ".t3", "userdata");
  mkdirSync(dir, { recursive: true }); mkdirSync(t3, { recursive: true });
  const rates = join(t3, "usage-model-rates.json");
  writeFileSync(rates, JSON.stringify({ document: {
    "claude-opus-5-6": { input_cost_per_token: 4e-6, output_cost_per_token: 2e-5, cache_read_input_token_cost: 2e-7, cache_creation_input_token_cost: 5e-6, cache_creation_input_token_cost_above_1hr: 8e-6 },
    "claude-haiku-5-5": { input_cost_per_token: 1e-7, output_cost_per_token: 5e-7, cache_read_input_token_cost: 1e-8, cache_creation_input_token_cost: 1.25e-7, cache_creation_input_token_cost_above_1hr: 2e-7,
      input_cost_per_token_above_100k_tokens: 5e-7, output_cost_per_token_above_100k_tokens: 2.5e-6, cache_read_input_token_cost_above_100k_tokens: 5e-8,
      cache_creation_input_token_cost_above_100k_tokens: 6.25e-7, cache_creation_input_token_cost_above_1hr_above_100k_tokens: 1e-6 },
  } }));
  const line = (id, model, usage) => JSON.stringify({ type: "assistant", timestamp: "2026-12-11T09:00:00Z", cwd: "/w/Telegram-App", message: { id, model, usage } });
  writeFileSync(join(dir, "session.jsonl"), [
    // 600k hourly and 400k five-minute tokens: 4.8 + 2.
    line("a", "claude-opus-5-6", { cache_creation_input_tokens: 1_000_000, cache_creation: { ephemeral_1h_input_tokens: 600_000, ephemeral_5m_input_tokens: 400_000 } }),
    // No split in the log: the five-minute price, 5.
    line("b", "claude-opus-5-6", { cache_creation_input_tokens: 1_000_000 }),
    // Exactly 100k is the base tier, 0.02; above it everything is on the long tier, 0.2 + 0.05.
    line("c", "claude-haiku-5-5", { cache_creation_input_tokens: 100_000, cache_creation: { ephemeral_1h_input_tokens: 100_000 } }),
    line("d", "claude-haiku-5-5", { cache_creation_input_tokens: 200_000, cache_read_input_tokens: 1_000_000, cache_creation: { ephemeral_1h_input_tokens: 200_000 } }),
  ].join("\n"));
  try {
    resetRatesForTests();
    loadRates(rates);
    const { coordination, dailySpend } = collect({ home, config, now: Date.parse("2026-12-12T00:00:00Z") });
    const usd = (model) => dailySpend.filter((row) => row.model === model).reduce((sum, row) => sum + row.usd, 0);
    assert.ok(Math.abs(usd("claude-opus-5-6") - 11.8) < 1e-9);
    assert.ok(Math.abs(usd("claude-haiku-5-5") - 0.27) < 1e-9);
    assert.ok(Math.abs(coordination.usd - 12.07) < 1e-9);
    assert.equal(dailySpend.reduce((sum, row) => sum + row.tokens, 0), 3_300_000);
  } finally { resetRatesForTests(); }
});

test("without a 90-day T3 report the longest one from a week up is reconciled with its own dates", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-short-period-")), t3 = join(home, ".t3", "userdata");
  mkdirSync(t3, { recursive: true });
  const read = (...entries) => {
    writeFileSync(join(t3, "usage-summary-cache-v1.json"), JSON.stringify({ entries }));
    return collect({ home, config, now: Date.parse("2026-12-12T13:00:00Z") });
  };
  const week = t3Entry("2026-12-12", 7, "2026-12-12T12:00:00Z"), month = t3Entry("2026-12-11", 30, "2026-12-11T12:00:00Z");
  assert.equal(read(week).reconciliationError, null);
  assert.equal(read(week).reconciliation.sinceDay, "2026-12-06");
  assert.equal(read(week, month).reconciliation.sinceDay, "2026-11-12");
  assert.equal(read(week, month, t3Entry("2026-12-10", 120, "2026-12-10T12:00:00Z")).reconciliation.sinceDay, "2026-09-12");
  const day = read(t3Entry("2026-12-12", 1, "2026-12-12T12:00:00Z"));
  assert.equal(day.reconciliation, null);
  assert.match(day.reconciliationError, /Нет сводки T3/);
});
