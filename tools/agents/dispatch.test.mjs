import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync as write } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIMITS, backoffMs, brief, isCritical, tierFor, preferFor, launchAll, launchOutcome, plan, prTaskId, saveState, rememberStarted, startedIssues, withStarted, withLock, CLAUDE_BURN_UNTIL, criticalArgs } from "./dispatch.mjs";

const t = (id, status, extra = {}) => ({ id, status, project: "nexeloq", title: `task ${id}`, depends: [], ...extra });

test("dispatcher prefers Claude below pace, keeps the normal cadence near it", () => {
  const pace = { allowedPct: 60, slackPct: 3, targetPct: 87, usedPct: 55 };
  const now = Date.parse("2026-12-28T12:00:00Z");
  assert.deepEqual(preferFor(1, false, 0, now, pace), ["--prefer", "claude"]);
  assert.deepEqual(preferFor(1, true, 0, now, pace), []);
  assert.deepEqual(preferFor(1, false, 0, now, { ...pace, usedPct: 60 }), []);
  assert.deepEqual(preferFor(1, false, 0, now, { ...pace, usedPct: 65 }), []);
});

test("fills verify, finish, build and Groshly lanes without exceeding the total", () => {
  const tasks = [t(1, "accepting"), t(2, "accepting"), t(3, "accepting"), t(4, "accepting"), t(5, "in_progress"), t(6, "in_progress"), t(7, "in_progress"),
    t(8, "queued"), t(9, "queued", { depends: [99] }), t(10, "queued", { project: "groshly" }), t(11, "queued", { project: "groshly" }), t(12, "queued", { project: "groshly" })];
  const { launch } = plan({ tasks, threads: [], load: 1 });
  assert.ok(launch.length >= 8 && launch.length <= 12);
  assert.ok(launch.filter((l) => l.task.project === "groshly").length >= 2);
  assert.ok(!launch.some((l) => l.task.id === 9), "blocked task must not start");
  assert.ok(launch.filter((l) => l.lane === "verify").length <= 5);
});

test("skips tasks with a live thread or a recent launch, and stops under load", () => {
  const tasks = [t(1, "accepting"), t(2, "accepting"), t(3, "queued")];
  const threads = [{ title: "V1 · task 1", status: "running", settled: false }];
  const now = 10_000_000_000;
  const out = plan({ tasks, threads, now, state: { "verify:2": now - 1000 }, load: 1 }).launch.map((l) => l.task.id);
  assert.deepEqual(out, [3]);
  assert.equal(plan({ tasks, threads: [], load: 50 }).reason, "load");
});

test("stops on low free memory and after repeated attempts on the same task", () => {
  const tasks = [t(1, "accepting"), t(2, "queued")];
  assert.equal(plan({ tasks, threads: [], freeMemPct: 5 }).reason, "memory");
  const now = 10_000_000_000;
  const out = plan({ tasks, threads: [], now, state: { "verify:1": now - 60_000, "n:verify:1": 3 } }).launch.map((l) => l.task.id);
  assert.deepEqual(out, [2]);
});

test("a task with an open PR is never built or verified again, only one finish run continues it", () => {
  const tasks = [t(119, "queued"), t(59, "accepting"), t(96, "in_progress"), t(5, "queued")];
  const prs = [{ head: "r119-build-mxnraoib" }, { head: "r119-build-mxn1k7zl" }, { head: "v59-verify-retry" }, { head: "t3/task-96-x" }];
  const { launch } = plan({ tasks, threads: [], prs, load: 1 });
  const by = (id) => launch.filter((l) => l.task.id === id).map((l) => l.lane);
  assert.deepEqual(by(119), ["finish"]);
  assert.deepEqual(by(59), ["finish"]);
  assert.deepEqual(by(96), ["finish"]);
  assert.deepEqual(by(5), ["build"]);
  const busy = plan({ tasks, threads: [{ title: "R119 · x", status: "running" }], prs, load: 1 }).launch;
  assert.ok(!busy.some((l) => l.task.id === 119), "live thread blocks every lane");
});

test("open PR task ids come from r/v/task- heads or an R/V title", () => {
  assert.equal(prTaskId({ head: "r133-crm-currency" }), 133);
  assert.equal(prTaskId({ head: "t3/r100-t3-spend" }), 100);
  assert.equal(prTaskId({ head: "task-135-in-progress" }), 135);
  assert.equal(prTaskId({ head: "claude/project-thread-ma5pir", title: "R137 · Скиллы" }), 137);
  assert.equal(prTaskId({ head: "docs/prod-testing-rules", title: "docs: rules" }), null);
});

test("attempts back off exponentially across lanes", () => {
  const tasks = [t(1, "in_progress")];
  const now = 10_000_000_000;
  const after = (ms, n) => plan({ tasks, threads: [], now, state: { "build:1": now - ms, "n:build:1": n }, load: 1 }).launch.length;
  assert.equal(backoffMs(1), LIMITS.cooldownMs);
  assert.equal(backoffMs(2), 2 * LIMITS.cooldownMs);
  assert.equal(after(LIMITS.cooldownMs + 1, 1), 1);
  assert.equal(after(LIMITS.cooldownMs + 1, 2), 0, "second retry waits twice as long");
  assert.equal(after(2 * LIMITS.cooldownMs + 1, 2), 1);
});

test("a launch counts only when delegate reports a started thread", () => {
  assert.deepEqual(launchOutcome(() => 'starting\n{\n  "provider": "codex_2",\n  "threadId": "mcp:abc"\n}\n'), { started: true, threadId: "mcp:abc" });
  assert.equal(launchOutcome(() => "{}").started, false);
  const limits = Object.assign(new Error("exit 75"), { status: 75, stderr: "Every provider is out of usage." });
  assert.deepEqual(launchOutcome(() => { throw limits; }), { started: false, reason: "limits" });
  assert.equal(launchOutcome(() => { throw Object.assign(new Error("x"), { status: 1, stderr: "boom" }); }).reason, "boom");
});

test("other naming forms still map to the task, and attempts add up across lanes", () => {
  assert.equal(prTaskId({ head: "verify-85-done" }), 85);
  assert.equal(prTaskId({ head: "docs/x", title: "Task 26: verified" }), 26);
  assert.equal(prTaskId({ head: "docs/y", title: "Задача 41: проверено" }), 41);
  const tasks = [t(7, "in_progress"), t(8, "in_progress")];
  const busy = plan({ tasks, threads: [{ title: "Задача 8 · доводка", status: "running" }], load: 1 }).launch.map((l) => l.task.id);
  assert.deepEqual(busy, [7]);
  const now = 10_000_000_000;
  const state = { "build:7": now - 5 * LIMITS.cooldownMs, "n:build:7": 2, "n:finish:7": 1 };
  assert.equal(plan({ tasks: [tasks[0]], threads: [], now, state, load: 1 }).launch.length, 0, "3 attempts over lanes stop the task");
});

test("a second tick waits while the lock is held, a stale lock is replaced", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dispatch-lock-"));
  const file = join(dir, "lock");
  let inner;
  await withLock(file, async () => { inner = withLock(file, () => "second"); });
  assert.deepEqual(inner, { locked: true });
  write(file, "999999:x");
  assert.equal(await withLock(file, () => "ran", { isAlive: () => false }), "ran", "dead owner's lock is replaced");
  write(file, "1:x");
  assert.deepEqual(withLock(file, () => "no", { isAlive: () => true }), { locked: true }, "a live owner keeps its lock at any age");
  await withLock(join(dir, "own"), () => write(join(dir, "own"), "other:token"));
  assert.equal((await import("node:fs")).readFileSync(join(dir, "own"), "utf8"), "other:token", "never removes another tick's lock");
});

test("prod checks run only in the Test workspace, never in the owner's Business workspace", () => {
  const task = { id: 1, title: "публикация тест", body: "b" };
  for (const lane of ["build", "verify", "finish"]) {
    const text = brief(lane, task, "abc");
    assert.doesNotMatch(text, /главном business workspace/, lane);
    assert.match(text, /ТОЛЬКО в workspace Test/, lane);
    assert.match(text, /Business никаких тестовых записей/, lane);
  }
});

test("brief tells executors not to wait for TDD seam confirmation", () => {
  const text = brief("build", { id: 1, title: "t", body: "b" }, "abc");
  assert.match(text, /Автономный режим/);
  assert.match(text, /не останавливайся с вопросом/);
});

test("every brief sends heavy checks through the shared lanes with two workers", () => {
  for (const lane of ["build", "finish", "verify"]) {
    const text = brief(lane, { id: 1, title: "t", body: "b" }, "abc");
    assert.match(text, /heavy\.sh/);
    assert.match(text, /--maxWorkers=2/);
  }
});

const AFTER = CLAUDE_BURN_UNTIL;
test("only every fourth non-critical launch prefers Claude, critical never", () => {
  assert.deepEqual(preferFor(0, false, 0, AFTER), ["--prefer", "claude"]);
  assert.deepEqual(preferFor(1, false, 0, AFTER), []);
  assert.deepEqual(preferFor(2, false, 0, AFTER), []);
  assert.deepEqual(preferFor(4, false, 0, AFTER), ["--prefer", "claude"]);
  assert.deepEqual(preferFor(0, true, 0, AFTER), []);
});

test("a first retry stays on Codex with a stronger tier and a rewritten brief; the second goes to Claude", () => {
  assert.deepEqual(preferFor(0, false, 1, AFTER), []);
  assert.deepEqual(preferFor(1, true, 1, AFTER), []);
  assert.deepEqual(preferFor(1, true, 2, AFTER), ["--prefer", "claude"]);
  assert.equal(tierFor("build", { title: "Иконки", estimate: 1 }, false, 1), "complex");
  assert.equal(tierFor("build", { title: "Иконки", estimate: 1 }, false, 0), "quick");
  assert.match(brief("build", { id: 1, title: "t", body: "b" }, "abc", 1), /ПОВТОРНЫЙ ЗАПУСК/);
  assert.doesNotMatch(brief("verify", { id: 7, title: "Иконки", body: "x", issue: 7, issueRef: "o/r#7" }, "abc"), /невозможный на проде/);
  assert.doesNotMatch(brief("build", { id: 1, title: "t", body: "b" }, "abc", 0), /ПОВТОРНЫЙ ЗАПУСК/);
});

test("finish brief tells executors to take the next slice instead of stopping", () => {
  const text = brief("finish", { id: 7, title: "t", body: "b" }, "abc");
  assert.match(text, /следующий непокрытый срез/);
  assert.match(text, /node tools\/agents\/merge-window\.mjs/);
  assert.doesNotMatch(text, /слоты UTC/); // a hand-written slot list goes stale (9977)
});

test("critical comes from the title only; trivial tasks use the quick tier", () => {
  assert.equal(isCritical({ title: "Публикации: сверка", body: "" }), true);
  assert.equal(isCritical({ title: "Иконки", body: "затрагивает публикации и финансы" }), false);
  assert.equal(tierFor("build", { title: "Иконки", estimate: 1 }), "quick");
  assert.equal(tierFor("build", { title: "Иконки", estimate: 3 }), "standard");
  assert.equal(tierFor("build", { title: "Деньги", estimate: 1 }), "critical");
  assert.equal(tierFor("verify", { title: "Деньги", estimate: 1 }), "standard");
});

test("prod acceptance is required only for critical classes, others get a smoke-only verify brief", async () => {
  const { needsProdAcceptance } = await import("./dispatch.mjs");
  assert.equal(needsProdAcceptance({ title: "Планирование и claims публикации ВП" }), true);
  assert.equal(needsProdAcceptance({ title: "Webhook бота Telegram" }), true);
  assert.equal(needsProdAcceptance({ title: "Платежи и долги", body: "" }), true);
  assert.equal(needsProdAcceptance({ title: "Railway deploy и cron" }), true);
  assert.equal(needsProdAcceptance({ title: "Иконки категорий в UI", body: "перенос кнопки" }), false);
  assert.equal(needsProdAcceptance({ title: "Смена валюты сделки", body: "пересчёт платежей и долгов" }), true);
  assert.match(brief("build", { id: 1, title: "t" }, "a"), /Статус после мержа/);
  assert.equal(needsProdAcceptance({ title: "Хотфикс: сменить валюту сделки (UAH → USD) из блока Finance transaction" }), true);
  const smoke = brief("verify", { id: 5, title: "Иконки категорий в UI", body: "x" }, "abc");
  assert.match(smoke, /дымов/);
  assert.doesNotMatch(smoke, /preflight-channels/);
  const full = brief("verify", { id: 6, title: "Публикация ВП по расписанию", body: "x" }, "abc");
  assert.match(full, /preflight-channels/);
});

test("review fixes: ads/payment/integration classes need prod acceptance; status after merge is accepting, never done", async () => {
  const { needsProdAcceptance } = await import("./dispatch.mjs");
  assert.equal(needsProdAcceptance({ title: "Планирование рекламы в календаре" }), true);
  assert.equal(needsProdAcceptance({ title: "Fix payment rounding" }), true);
  assert.equal(needsProdAcceptance({ title: "Сценарий не воспроизводится локально" }), true);
  assert.equal(needsProdAcceptance({ title: "Иконки категорий в UI", body: "x" }), false);
  const b = brief("build", { id: 1, title: "t" }, "a");
  assert.match(b, /всегда accepting, никогда сразу done/);
  assert.doesNotMatch(brief("finish", { id: 1, title: "t" }, "a"), /ставь status: done/);
  assert.match(brief("verify", { id: 5, title: "Иконки", body: "x" }, "a"), /дымов/);
});

test("a task out of attempts gets a fresh try after the rest period", () => {
  const tasks = [t(1, "in_progress")];
  const now = 10_000_000_000;
  const at = (ms) => plan({ tasks, threads: [], now, state: { "finish:1": now - ms, "n:finish:1": LIMITS.maxAttempts }, load: 1 }).launch.length;
  assert.equal(at(LIMITS.exhaustedRetryMs - 60_000), 0, "still resting");
  assert.equal(at(LIMITS.exhaustedRetryMs + 60_000), 1, "retried after the rest");
});

test("stage 2 builds use free slots when few stage 1 builds are ready, and wait when many are", () => {
  const few = [t(1, "queued", { stage: 1 }), t(2, "queued", { stage: 2 }), t(3, "queued", { stage: 2 })];
  assert.deepEqual(plan({ tasks: few, threads: [], load: 1 }).launch.map((l) => l.task.id).sort(), [1, 2, 3]);
  const many = [...Array.from({ length: 13 }, (_, i) => t(100 + i, "queued", { stage: 1 })), t(2, "queued", { stage: 2 })];
  const ids = plan({ tasks: many, threads: [], load: 1 }).launch.map((l) => l.task.id);
  assert.ok(!ids.includes(2), "stage 2 waits while a stage 1 backlog fills the slots");
});

test("a draft PR with the number of an accepting task does not hold its verification", () => {
  for (const [id, pr] of [[7, { head: "r7-other-work" }], [12, { head: "t3/other-work", title: "R12 · Other work" }]]) {
    const lanes = (status, draft) => plan({ tasks: [t(id, status)], threads: [], prs: [{ ...pr, draft }], load: 1 }).launch.map((l) => l.lane);
    assert.deepEqual(lanes("accepting", true), ["verify"]);
    // A ready PR is unmerged work of the task, and a draft still belongs to unfinished work.
    assert.deepEqual(lanes("accepting", false), ["finish"]);
    assert.deepEqual(lanes("queued", true), ["finish"]);
    assert.deepEqual(lanes("in_progress", true), ["finish"]);
  }
});

test("build and finish attempts do not park a task that reached accepting", () => {
  const now = Date.parse("2026-12-22T07:00:00Z");
  const tasks = [{ id: 1, status: "accepting", title: "t" }];
  const state = { "build:1": now - 60_000, "n:build:1": 2, "finish:1": now - 60_000, "n:finish:1": 2 };
  const lanes = (s) => plan({ tasks, threads: [], now, state: s }).launch.map((o) => o.lane);
  assert.deepEqual(lanes(state), ["verify"]);
  assert.deepEqual(lanes({ ...state, "verify:1": now - 60_000, "n:verify:1": LIMITS.maxAttempts }), []);
});

test("until the Claude reset every launch prefers Claude", () => {
  for (const critical of [false, true]) assert.deepEqual(preferFor(1, critical, 0, CLAUDE_BURN_UNTIL - 1), ["--prefer", "claude"]);
});

// 9981: the log named another task's budget warning instead of the real failure.
const BUDGET_NOISE = "over budget #27 Процессы: 388501k tokens > budget 8990k (median of last 10 closed x1.5); 39 agent sessions\n";
const exitWith = (status, { stdout = "", stderr = "" }) => () => { throw Object.assign(new Error("Command failed"), { status, stdout, stderr }); };

test("a failed launch reports the provider's error, never the notices printed before it", () => {
  const rejected = "Model gpt-6.1-luna is not advertised by provider codex_x. Advertised models: gpt-6-luna";
  const notices = `${BUDGET_NOISE}  codex_4 not used: резерв\n  codex_x: weekly quota unknown; provider will check availability\nstarting on codex_x gpt-6.1-luna (reasoningEffort=low)\n`;
  const json = JSON.stringify({ provider: "codex_x", error: rejected, exitCode: 1 }, null, 2);
  assert.equal(launchOutcome(exitWith(1, { stdout: json, stderr: notices })).reason, rejected);
  assert.equal(launchOutcome(exitWith(69, { stderr: `${notices}T3 Code data not found in /x. Open T3 Code once.\n` })).reason, "T3 Code data not found in /x. Open T3 Code once.");
  const crash = `${BUDGET_NOISE}file:///x/delegate.mjs:10\n  throw new Error("boom")\n        ^\n\nError: boom\n    at main (file:///x:1:1)\n\nNode.js v24.18.0\n`;
  assert.equal(launchOutcome(exitWith(1, { stderr: crash })).reason, "Error: boom");
  assert.match(launchOutcome(exitWith(1, { stderr: BUDGET_NOISE })).reason, /exit code 1/);
});

test("a logged reason is one short line without credentials", () => {
  const { reason } = launchOutcome(exitWith(1, { stdout: JSON.stringify({ error: `clone https://user:hunter2@host/x failed\nBearer abcdefghijklmnop1234 ${"x".repeat(900)}` }) }));
  assert.doesNotMatch(reason, /hunter2|abcdefghijklmnop1234|\n/);
  assert.ok(reason.length <= 300);
  const leaks = 'GET https://host/path?token=s3cretvalue&x=1 failed: {"api_key": "s3cretvalue"} password=s3cretvalue access_token: s3cretvalue secret="two s3cretvalue" passwd=\'a s3cretvalue\' Authorization: Basic s3cretvalue';
  const clean = launchOutcome(exitWith(1, { stderr: leaks })).reason;
  assert.doesNotMatch(clean, /s3cretvalue/);
  assert.match(clean, /GET https:\/\/host\/path\?\[redacted\] failed/);
});

test("an error that only mentions a notice phrase is still reported", () => {
  for (const line of ["Provider refused: weekly quota unknown to the server", "Error: account x not used: disabled", "tasks: cannot read directory"])
    assert.equal(launchOutcome(exitWith(1, { stderr: `${BUDGET_NOISE}${line}\n` })).reason, line);
  assert.equal(launchOutcome(exitWith(1, { stderr: `${BUDGET_NOISE}  codex_x not used: login expired\n` })).reason, "delegate exit code 1: codex_x not used: login expired");
});

const entries = (...ids) => ids.map((id) => ({ lane: "finish", task: t(id, "in_progress") }));

test("state is saved after every launch, so a pass killed midway keeps its attempts and pauses", () => {
  const saved = [];
  const state = {};
  let beforeThird;
  const start = ({ task }) => {
    if (task.id === 3) beforeThird = [...saved];
    return task.id === 1 ? { started: true, threadId: "mcp:1" } : { started: false, reason: "boom" };
  };
  launchAll({ launch: entries(1, 2, 3), state, start, save: (s) => saved.push({ ...s }), now: () => 5000, warn: () => {} });
  assert.deepEqual(beforeThird, [
    { "finish:1": 5000, "n:finish:1": 1 },
    { "finish:1": 5000, "n:finish:1": 1, "fail:finish:2": 5000, "nf:finish:2": 1 },
  ]);
});

test("a launch whose preparation throws is paused like any failed one and the pass goes on", () => {
  const state = {};
  const warned = [];
  const start = ({ task }) => { if (task.id === 1) throw new Error("ENOSPC: no space left on device"); return { started: true }; };
  const out = launchAll({ launch: entries(1, 2), state, start, save: () => {}, now: () => 7, warn: (l) => warned.push(l) });
  assert.deepEqual(out.started, ["finish:2"]);
  assert.equal(state["fail:finish:1"], 7);
  assert.match(warned[0], /finish:1 not started: ENOSPC/);
});

test("a started launch clears earlier failures; account limits stop the pass and pause no task", () => {
  const state = { "fail:finish:1": 1, "nf:finish:1": 3 };
  const warned = [];
  const start = ({ task }) => (task.id === 1 ? { started: true } : { started: false, reason: "limits" });
  const out = launchAll({ launch: entries(1, 2, 3), state, start, save: () => {}, now: () => 9, warn: (l) => warned.push(l) });
  assert.deepEqual(out, { planned: ["finish:1", "finish:2"], started: ["finish:1"], reason: "limits" });
  assert.deepEqual(state, { "finish:1": 9, "n:finish:1": 1 });
  assert.match(warned[0], /finish:2 not started: limits/);
});

test("pace-blocked ordinary work does not stop a later critical launch", () => {
  const paceError = Object.assign(new Error("exit"), { status: 76 });
  const blocked = launchOutcome(() => { throw paceError; });
  assert.equal(blocked.reason, "pace");
  const state = {};
  const launch = [{ lane: "build", task: t(1, "queued") }, { lane: "build", task: t(2, "queued", { title: "публикация" }) }];
  const result = launchAll({ launch, state, start: ({ task }) => task.id === 1 ? blocked : { started: true }, save: () => {}, now: () => 9, warn: () => {} });
  assert.deepEqual(result.started, ["build:2"]);
  assert.equal(state["fail:build:1"], undefined);
});

test("critical verification forwards the critical flag to the router", () => {
  const task = { title: "публикация" };
  assert.equal(tierFor("verify", task), "standard");
  assert.deepEqual(criticalArgs(task), ["--critical"]);
  assert.deepEqual(criticalArgs({ title: "иконки" }), []);
});

test("pace warning is not mistaken for a provider failure", () => {
  const error = Object.assign(new Error("exit"), { status: 1, stderr: "  Claude: недельный темп 75% выше допустимых 60% (цель 87%)\nError: failed\n" });
  assert.equal(launchOutcome(() => { throw error; }).reason, "Error: failed");
  error.stderr = "  Claude: недельный темп 75% выше допустимых 60% (цель 87%)\n";
  assert.equal(launchOutcome(() => { throw error; }).reason, "delegate exit code 1, no error text");
});

test("a task that failed to start waits like an attempt, without using one up", () => {
  const now = 10_000_000_000;
  const ids = (status, state) => plan({ tasks: [t(1, status)], threads: [], now, state, load: 1 }).launch.length;
  const { cooldownMs, exhaustedRetryMs } = LIMITS;
  for (const [lane, status] of [["finish", "in_progress"], ["build", "queued"], ["verify", "accepting"]]) {
    assert.equal(ids(status, { [`fail:${lane}:1`]: now - 60_000, [`nf:${lane}:1`]: 1 }), 0, `${lane}: next pass`);
    assert.equal(ids(status, { [`fail:${lane}:1`]: now - cooldownMs - 1, [`nf:${lane}:1`]: 1 }), 1, `${lane}: after the pause`);
    assert.equal(ids(status, { [`fail:${lane}:1`]: now - cooldownMs - 1, [`nf:${lane}:1`]: 2 }), 0, `${lane}: second failure waits longer`);
    assert.equal(ids(status, { [`fail:${lane}:1`]: now - exhaustedRetryMs - 1, [`nf:${lane}:1`]: 40 }), 1, `${lane}: the pause is capped`);
  }
  assert.equal(ids("accepting", { "fail:finish:1": now - 1000, "nf:finish:1": 1 }), 1, "a finish failure does not park verification");
  const withPr = plan({ tasks: [t(1, "queued")], threads: [], prs: [{ head: "r1-x" }], now, state: { "fail:build:1": now - 1000, "nf:build:1": 1 }, load: 1 }).launch;
  assert.deepEqual(withPr.map((l) => l.lane), ["finish"], "a build failure does not hold the finish run of its PR");
});

test("saveState replaces the file atomically and leaves no temporary file", () => {
  const dir = mkdtempSync(join(tmpdir(), "dispatch-state-"));
  const file = join(dir, "state.json");
  saveState(file, { a: 1 });
  saveState(file, { a: 2 });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { a: 2 });
  assert.deepEqual(readdirSync(dir), ["state.json"]);
});

test("an Issue task waits for the deploy before verification and gets Issue commands", () => {
  const tasks = [t(1, "accepting", { issue: 2700, waitDeploy: true }), t(2, "accepting", { issue: 2701, issueRef: "o/tasks#2701", area: "crm" }), t(3, "queued", { depends: [1] })];
  const { launch } = plan({ tasks, threads: [], load: 1 });
  assert.deepEqual(launch.map((l) => `${l.lane}:${l.task.id}`).sort(), ["build:3", "verify:2"]);
  assert.match(brief("verify", tasks[1], "abc"), /issues\.mjs close 2701/);
  assert.match(brief("build", tasks[1], "abc", 1), /areas\/crm\.md[\s\S]*status 2701 merged/);
  assert.match(brief("build", tasks[1], "abc"), /Refs o\/tasks#2701/);
  assert.equal(brief("build", tasks[1], "abc", 1).match(/ИСТОЧНИК/g).length, 1);
  assert.doesNotMatch(brief("build", t(4, "queued"), "abc"), /issues\.mjs/);
});

test("a queued Issue with a live thread gets its label again", () => {
  const tasks = [t(1, "queued", { issue: 11 }), t(2, "queued", { issue: 12 }), t(3, "queued", { issue: 13 }), t(4, "blocked", { issue: 14 }), t(5, "queued")];
  const threads = [{ title: "R2 · x", status: "running" }, { title: "R3 · x", status: "completed" }, { title: "R4 · x", status: "running" }];
  assert.deepEqual(startedIssues({ tasks, threads }), [12]);
});

test("a started Issue gets no second executor in any lane while its label is still new, even after the cooldown", () => {
  const state = {};
  const saved = [];
  const tasks = [t(20001, "queued", { issue: 1 }), t(20002, "queued", { issue: 2 })];
  launchAll({ launch: [{ lane: "build", task: tasks[0] }], state, now: () => 1000, save: (s) => saved.push(structuredClone(s)),
    start: ({ task }) => { rememberStarted(state, task.issue); return { started: true }; } });
  assert.deepEqual(saved[0]["issues:started"], [1], "saved together with the launch");
  const { launch } = plan({ tasks: withStarted(tasks, state), threads: [], state, now: 1000 + LIMITS.cooldownMs * 10, load: 1 });
  assert.deepEqual(launch.map((l) => `${l.lane}:${l.task.id}`).sort(), ["build:20002"]);
});

test("a verify brief covers a step production cannot show locally instead of leaving the task open", () => {
  const full = brief("verify", { id: 6, title: "Публикация ВП по расписанию", body: "x", issue: 6, issueRef: "o/r#6" }, "abc");
  assert.match(full, /на проде не воспроизвести/);
  assert.match(full, /никогда не закрывают/);
  assert.doesNotMatch(brief("build", { id: 6, title: "Публикация ВП", body: "x" }, "abc"), /на проде не воспроизвести/);
});
