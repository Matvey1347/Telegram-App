// Runs the real router against a stand-in t3 CLI and an empty home: nothing
// here can start an agent or touch the machine's own dispatcher state (9981).
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileFingerprint } from "./codex-quota-read.mjs";
import { launchAll, launchOutcome } from "./dispatch.mjs";

const ROUTER = fileURLToPath(new URL("./delegate.mjs", import.meta.url));
const CATALOG = ["gpt-6-luna", "claude-haiku-5-5", "gpt-6.1-terra"];

function route({ env = {}, catalog = CATALOG, failModel, base, parallel = false, config = { codexPlusOpen: true }, providers = { codex_x: { driver: "codex", enabled: true }, claudeAgent: { driver: "claudeAgent", enabled: true } }, prepare } = {}) {
  const home = mkdtempSync(join(tmpdir(), "delegate-launch-"));
  const state = join(home, "state");
  const calls = join(home, "calls");
  mkdirSync(join(home, ".t3", "userdata"), { recursive: true });
  mkdirSync(state);
  writeFileSync(calls, "");
  writeFileSync(join(state, "config.json"), JSON.stringify(config));
  // A held lock keeps the detached graph refresh from doing any work.
  writeFileSync(join(state, "graph-refresh.lock"), "test");
  writeFileSync(join(home, ".t3", "userdata", "settings.json"), JSON.stringify({ providerInstances: providers }));
  const extra = prepare?.({ home, state });
  if (extra) writeFileSync(join(state, "config.json"), JSON.stringify(extra.config));
  const t3 = join(home, "t3");
  writeFileSync(t3, `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === "--version") process.exit(0);
if (a[1] === "show") { console.log(JSON.stringify({ thread: { status: "completed" } })); process.exit(0); }
const model = a[a.indexOf("--model") + 1];
require("fs").writeFileSync(${JSON.stringify(join(home, "message"))}, require("fs").readFileSync(0));
require("fs").appendFileSync(${JSON.stringify(calls)}, model + "\\n");
if (${JSON.stringify(failModel)} === "*" || model === ${JSON.stringify(failModel)}) { console.error("could not create worktree"); process.exit(1); }
if (!${JSON.stringify(catalog)}.includes(model)) { console.error("Model " + model + " is not advertised by provider " + a[a.indexOf("--provider") + 1] + ". Advertised models: x"); process.exit(1); }
console.log(JSON.stringify({ threadId: "mcp:test" }));
`, { mode: 0o755 });
  const args = [ROUTER, "run", "--tier", "quick", "--kind", "backend", "--title", "R1", ...(env.T3CODE_THREAD_ID ? [] : ["--no-report"])];
  if (base) { writeFileSync(join(home, "base.json"), JSON.stringify(base)); args.push("--usage-base", join(home, "base.json")); }
  const command = [...args, "text"];
  const launcher = `const {spawn} = require("node:child_process"); const args = JSON.parse(process.argv[1]);
Promise.all([1, 2].map(() => new Promise(resolve => { const p = spawn(process.execPath, args); let out = "";
p.stdout.on("data", chunk => out += chunk); p.on("close", status => resolve({status, out})); })))
.then(results => console.log(JSON.stringify(results)));`;
  const res = spawnSync(process.execPath, parallel ? ["-e", launcher, JSON.stringify(command)] : command, {
    encoding: "utf8",
    env: { PATH: extra ? `${extra.path}:${process.env.PATH}` : process.env.PATH, HOME: home, T3CODE_CLI_PATH: t3, T3CODE_HOME: join(home, ".t3"), NEXELOQ_AGENT_LIMITS: join(state, "limits.json"), NEXELOQ_AGENT_STATE: state, NEXELOQ_NO_SITE_REFRESH: "1", ...env },
  });
  return { ...res, message: readFileSync(join(home, "message"), "utf8"), models: readFileSync(calls, "utf8").trim().split("\n") };
}

const base = { at: new Date().toISOString(), perTask: {}, codexAccounts: {} };

test("a quick task starts on the Luna model T3 offers", () => {
  const res = protectedRoute({ pro: true });
  assert.deepEqual(res.models, ["gpt-6-luna"]);
  assert.equal(res.status, 0);
  assert.equal(JSON.parse(res.stdout).threadId, "mcp:test");
});

test("a model missing from the T3 catalog moves on to the next candidate", () => {
  const res = protectedRoute({ pro: true, catalog: ["claude-haiku-5-5"] });
  assert.deepEqual(res.models, ["gpt-6-luna", "claude-haiku-5-5"]);
  assert.equal(res.status, 0);
});

test("when T3 rejects every model the router says so instead of blaming limits", () => {
  const res = route({ base, catalog: [] });
  assert.equal(res.status, 1);
  assert.match(JSON.parse(res.stdout).error, /not advertised by provider/);
  assert.doesNotMatch(res.stderr, /out of usage/);
});

test("the router does not start either protected account without verified quotas, even via an alias", () => {
  const identities = { codex_2: "d8b71154-7cd1-4bf7-8975-0e7b7dab0f46", codex_4: "ad6ed4dc-edbf-4d62-8ac1-37ff9dfd0f70" };
  for (const [id, identity] of Object.entries(identities)) {
    for (const instance of [id, "alias"]) {
      const res = route({ base, providers: { [instance]: { driver: "codex", enabled: true }, claudeAgent: { driver: "claudeAgent", enabled: true } },
        config: { codexPlusOpen: true, codexInstanceAccounts: { [instance]: identity } } });
      assert.equal(JSON.parse(res.stdout).provider, "claudeAgent", `${id} through ${instance}`);
      assert.deepEqual(res.models, ["claude-haiku-5-5"]);
    }
  }
});

test("parallel router invocations cannot select a protected account without a live reading", () => {
  const res = route({ base, parallel: true, providers: { codex_2: { driver: "codex", enabled: true }, claudeAgent: { driver: "claudeAgent", enabled: true } },
    config: { codexPlusOpen: true } });
  const results = JSON.parse(res.stdout);
  assert.deepEqual(results.map(r => [r.status, JSON.parse(r.out).provider]), [[0, "claudeAgent"], [0, "claudeAgent"]]);
  assert.deepEqual(res.models, ["claude-haiku-5-5", "claude-haiku-5-5"]);
});

const DIMA = "ad6ed4dc-edbf-4d62-8ac1-37ff9dfd0f70";
const dima = { driver: "codex", enabled: true };
// A stand-in `codex app-server` answering with the given usage, and T3's run table.
function protectedRoute({ fiveHour = 10, weekly = 10, running = false, runningCount = Number(running), maxRuns, minFreeWeeklyPct, protectedAlias = false, guard = true, parallel = false, pro = false, denied = false, catalog = CATALOG, failModel } = {}) {
  const instance = pro ? "codex_x" : "codex_4";
  const account = pro ? "test-pro" : DIMA;
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  const answers = { 1: {}, 2: { account: { type: "chatgpt", email: "dima@example.test" } },
    3: { accountId: account, ordinaryUsageAllowed: !denied, rateLimits: { planType: pro ? "pro" : "plus", primary: { usedPercent: fiveHour, windowDurationMins: 300, resetsAt },
      secondary: { usedPercent: weekly, windowDurationMins: 10080, resetsAt } } } };
  const providers = { [instance]: dima, claudeAgent: { driver: "claudeAgent", enabled: true } };
  return route({ parallel, providers, base, catalog, failModel, prepare({ home, state }) {
    const bin = join(home, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "codex"), `#!${process.execPath}
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id } = JSON.parse(line);
  if (id) console.log(JSON.stringify({ id, result: ${JSON.stringify(answers)}[id] }));
});
`, { mode: 0o755 });
    const sql = `create table orchestration_v2_projection_runs (run_id text, thread_id text, status text, provider_instance_id text);
      create table orchestration_v2_projection_threads (thread_id text, payload_json text, deleted_at text);
      ${Array.from({ length: runningCount }, (_, i) => `insert into orchestration_v2_projection_runs values ('r${i}','t${i}','running','${i % 2 ? instance : "alias"}'); insert into orchestration_v2_projection_threads values ('t${i}','{}',null);`).join(" ")}`;
    execFileSync("sqlite3", [join(home, ".t3", "userdata", "statev2.sqlite"), sql]);
    if (guard) writeFileSync(join(state, "quota-guard.json"), JSON.stringify({ at: new Date().toISOString(), canInterrupt: true, pid: process.pid }));
    return { path: bin, config: { codexPlusOpen: true, accounts: { [account]: { maxRuns, minFreeWeeklyPct } }, codexInstanceAccounts: { [instance]: account, alias: account, ...(protectedAlias ? { codex_4: account } : {}) },
      codexQuotaBindings: { [instance]: { codexHome: home, profileFingerprint: profileFingerprint(dima),
        emailSha256: createHash("sha256").update("dima@example.test").digest("hex") } } } };
  } });
}

test("Pro with an explicit zero reserve can start at 99% but not at 100%", () => {
  for (const [weekly, provider] of [[99, "codex_x"], [100, "claudeAgent"]]) {
    const res = protectedRoute({ pro: true, minFreeWeeklyPct: 0, weekly });
    assert.equal(JSON.parse(res.stdout).provider, provider, res.stderr);
  }
});

test("account run limits include all aliases and protected accounts stay limited to one", () => {
  for (const [options, expected] of [
    [{ pro: true, runningCount: 1, maxRuns: 2 }, "codex_x"],
    [{ pro: true, runningCount: 2, maxRuns: 2 }, "claudeAgent"],
    [{ pro: true, runningCount: 1 }, "claudeAgent"],
    [{ pro: true, runningCount: 1, maxRuns: 8, protectedAlias: true }, "claudeAgent"],
    [{ runningCount: 1, maxRuns: 8 }, "claudeAgent"],
  ]) {
    const res = protectedRoute(options);
    assert.equal(JSON.parse(res.stdout).provider, expected, res.stderr);
    if (expected === "claudeAgent") assert.match(res.stderr, /уже идёт прогон/);
  }
});

test("a protected account starts when both live windows are low and nothing runs on it", () => {
  const res = protectedRoute();
  assert.equal(JSON.parse(res.stdout).provider, "codex_4", res.stderr);
});

test("a protected account is not started near the reserve, while busy or without the watchdog", () => {
  for (const [options, reason] of [[{ fiveHour: 51 }, /5 ч 51%/], [{ weekly: 61 }, /неделя 61%/],
    [{ running: true }, /уже идёт прогон/], [{ guard: false }, /сторож/]]) {
    const res = protectedRoute(options);
    assert.equal(JSON.parse(res.stdout).provider, "claudeAgent", res.stderr);
    assert.match(res.stderr, reason);
  }
});

test("Pro falls back to Claude without live quota, watchdog or free account slot", () => {
  for (const options of [{ weekly: 76 }, { guard: false }, { running: true }, { denied: true }]) {
    const res = protectedRoute({ pro: true, ...options });
    assert.equal(JSON.parse(res.stdout).provider, "claudeAgent", res.stderr);
  }
});

test("a Codex startup failure without a thread falls back to Claude", () => {
  const res = protectedRoute({ pro: true, failModel: "gpt-6-luna" });
  assert.equal(JSON.parse(res.stdout).provider, "claudeAgent", res.stderr);
});

test("startup failures are reported as task errors instead of exhausted limits", () => {
  const res = protectedRoute({ pro: true, failModel: "*" });
  assert.equal(res.status, 1);
  assert.match(JSON.parse(res.stdout).error, /could not create worktree/);
});

test("a failed worktree does not stop the next task in the dispatcher", () => {
  const state = {};
  const launch = [1, 2].map(id => ({ lane: "build", task: { id } }));
  const outcome = launchAll({ launch, state, now: () => 10, save: () => {}, warn: () => {}, start: ({ task }) =>
    launchOutcome(() => {
      const res = protectedRoute({ pro: true, failModel: task.id === 1 ? "*" : undefined });
      if (res.status) throw Object.assign(new Error("router failed"), { status: res.status, stderr: res.stderr });
      return res.stdout;
    }) });
  assert.deepEqual(outcome.started, ["build:2"]);
  assert.equal(state["fail:build:1"], 10);
});

test("parallel Pro starts share one account slot", () => {
  const res = protectedRoute({ pro: true, parallel: true });
  const providers = JSON.parse(res.stdout).map(r => JSON.parse(r.out).provider);
  assert.deepEqual(providers.sort(), ["claudeAgent", "codex_x"]);
});

test("every executor is told to settle its thread, with or without a coordinator (Issue 150)", () => {
  const alone = route({ base });
  assert.match(alone.message, /t3_thread_organize с action "settle"/);
  assert.doesNotMatch(alone.message, /thread send/);
  assert.match(alone.message, /Блокер сначала запиши/);
  const reporting = route({ base, env: { T3CODE_THREAD_ID: "mcp:boss" } });
  assert.match(reporting.message, /thread send mcp:boss[\s\S]*t3_thread_organize с action "settle"/);
});
