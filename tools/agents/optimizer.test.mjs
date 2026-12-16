import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMIT_TICKS_MIN, QUIET_MS, buildReport, duplicatePrGroups, launchThread, loadPrFiles, pickThread, sh, shouldSend } from "./optimizer.mjs";
import { attribute, classifyCwd } from "./usage-collect.mjs";

const usage = (coord, dev) => ({ coordination: { usd: coord }, perTask: { 1: { usd: dev } } });

test("report flags coordination over 25%, duplicate PRs, stopped threads and a stale CI queue", () => {
  const r = buildReport({
    usage: usage(50, 100),
    prs: [{ number: 1, head: "r7-build-a", files: ["a.ts", "b.ts"] }, { number: 2, head: "r7-build-b", files: ["a.ts", "b.ts"] }, { number: 3, head: "r8-x", files: ["z.ts"] }],
    ciQueued: 14, ciSuperseded: 3,
    dispatchLines: ['{"reason":"ok","stopped":["R100 768m"]}', '{"reason":"limits"}', "not json"],
    exhausted: { codex_2: Date.parse("2026-12-15T10:00:00Z") }, now: Date.parse("2026-12-14T22:00:00Z"),
  });
  assert.equal(r.actionable, true);
  assert.match(r.text, /Координация 50%.*превышен/);
  assert.match(r.text, /Дубли PR.*#7: PR 1, PR 2/);
  assert.doesNotMatch(r.text, /#8:/);
  assert.match(r.text, /R100 768m/);
  assert.match(r.text, /в очереди 14, устаревших прогонов 3/);
  assert.match(r.text, /codex_2 до 12-15T10:00Z/);
});

test("a healthy pipeline only gets a heartbeat every 6 hours, never more than hourly", () => {
  const calm = buildReport({ usage: usage(10, 100) });
  assert.equal(buildReport({ usage: { ...usage(10, 100), accounts: [{ label: "Claude Max", weeklyPct: 93 }] } }).actionable, true, "a limit alone is actionable");
  assert.equal(buildReport({ usage: usage(10, 100), exhausted: { codex_2: 2e12 }, now: 1e12 }).actionable, true);
  assert.equal(calm.actionable, false);
  const now = 100 * QUIET_MS;
  assert.equal(shouldSend({ report: calm, lastSentAt: now - 60 * 60_000, now }), false);
  assert.equal(shouldSend({ report: calm, lastSentAt: now - QUIET_MS, now }), true);
  const hot = buildReport({ usage: usage(90, 100) });
  assert.equal(shouldSend({ report: hot, lastSentAt: now - 30 * 60_000, now }), false);
  assert.equal(shouldSend({ report: hot, lastSentAt: now - 60 * 60_000, now }), true);
});

test("the optimizer's own spend is a separate line, not coordination", () => {
  const cwd = "/Users/x/.t3/worktrees/Telegram-App/optimizer-mxabc-0123456789abcdef";
  assert.equal(classifyCwd(cwd).role, "optimizer");
  const spend = [{ cwd, account: "a", provider: "codex", weighted: 1, tokens: 10, usd: 2, at: "2026-12-14T10:00:00Z" },
    { cwd: "/Users/x/Documents/Telegram-App", account: "a", provider: "claude", weighted: 1, tokens: 10, usd: 5, at: "2026-12-14T10:00:00Z" }];
  const out = attribute({ accounts: [], spend, tasks: [] });
  assert.equal(out.optimizer.usd, 2);
  assert.equal(out.coordination.usd, 5);
  assert.match(buildReport({ usage: { ...usage(5, 100), optimizer: out.optimizer } }).text, /Сам оптимизатор: \$2/);
});

test("regression 156: a child process printing over 1 MB does not die with ENOBUFS", () => {
  const out = sh("node", ["-e", "process.stdout.write('x'.repeat(3e6))"]);
  assert.equal(out.length, 3e6);
});

test("regression 156: a standing ratio breach alone is not actionable; it is re-sent only when it moves 5 points", () => {
  const r = buildReport({ usage: usage(62, 100) });
  assert.equal(r.exceeded, true);
  assert.equal(r.actionable, false);
  const now = 100 * QUIET_MS;
  const fresh = now - 60 * 60_000;
  assert.equal(shouldSend({ report: r, lastSentAt: fresh, lastRatioPct: 62, now }), false);
  assert.equal(shouldSend({ report: r, lastSentAt: fresh, lastRatioPct: 58, now }), false);
  assert.equal(shouldSend({ report: r, lastSentAt: fresh, lastRatioPct: 50, now }), true);
  assert.equal(shouldSend({ report: r, lastSentAt: fresh, lastRatioPct: null, now }), true);
});

test("the report says how many dollars to cut and from which model to reach 25%", () => {
  const u = { coordination: { usd: 62, models: { "opus": 50, "haiku": 12 } }, perTask: { 1: { usd: 100 } } };
  assert.match(buildReport({ usage: u }).text, /убрать ~\$37 координации.*opus \(\$50\)/);
  assert.doesNotMatch(buildReport({ usage: usage(10, 100) }).text, /Чтобы выйти/);
});

test("a few limit ticks are routine; many ticks or a down service are actionable", () => {
  const lim = (n) => Array(n).fill('{"reason":"limits"}');
  assert.equal(buildReport({ usage: usage(10, 100), dispatchLines: lim(LIMIT_TICKS_MIN - 1) }).actionable, false);
  assert.equal(buildReport({ usage: usage(10, 100), dispatchLines: lim(LIMIT_TICKS_MIN) }).actionable, true);
  const down = buildReport({ usage: usage(10, 100), dispatchLines: ['{"reason":"ok","optimizer":"down"}'] });
  assert.equal(down.actionable, true);
  assert.match(down.text, /Служба оптимизатора не загружена/);
});

test("a settled or failed optimizer thread is replaced; a live one titled «Оптимизатор» is adopted", () => {
  const t = (threadId, o = {}) => ({ threadId, title: "Оптимизатор", status: "completed", settledAt: null, ...o });
  assert.equal(pickThread([t("a", { settledAt: "2026-12-15T08:17:00Z" })], "a"), null);
  assert.equal(pickThread([t("a", { status: "failed" })], "a"), null);
  assert.equal(pickThread([t("a")], "a").threadId, "a");
  assert.equal(pickThread([t("old", { settledAt: "x" }), t("new")], "old").threadId, "new");
  assert.equal(pickThread([{ ...t("z"), title: "Другое" }], "q"), null);
});

test("regression 156: when the codex launch fails the optimizer thread starts on claude", () => {
  const calls = [];
  const out = launchThread("x", (p) => { calls.push(p); if (p === "codex") throw new Error("codex_2 down"); return "ok"; });
  assert.equal(out, "ok");
  assert.deepEqual(calls, ["codex", "claude"]);
});

test("duplicate PRs need >half shared files; slices and stacked PRs are not duplicates", () => {
  const pr = (number, head, files, base = "main") => ({ number, head, base, files });
  const ids = (prs) => duplicatePrGroups(prs).map(([id]) => id);
  assert.deepEqual(ids([pr(1, "r7-a", ["a", "b", "c"]), pr(2, "r7-b", ["a", "b", "x"])]), ["7"], "2 of 3 shared");
  assert.deepEqual(ids([pr(1, "r7-a", ["a", "b", "c", "d"]), pr(2, "r7-b", ["a", "x", "y", "z"])]), [], "slices of one task");
  assert.deepEqual(ids([pr(1, "r7-a", ["a", "b"]), pr(2, "r7-b", ["a", "b"], "r7-a")]), [], "stack: base is the other head");
  assert.deepEqual(ids([pr(1, "r7-a", ["a", "b"]), pr(2, "r7-b")]), [], "unknown files are not a duplicate");
  assert.deepEqual(duplicatePrGroups([pr(1, "r7-a", ["a"]), pr(2, "r7-b", ["a"]), pr(3, "r7-c", ["q"])])[0][1], [1, 2]);
});

test("PR files are loaded across all pages; a failed request skips only that PR", async () => {
  const names = (from, n) => Array.from({ length: n }, (_, i) => ({ filename: `f${from + i}` }));
  const calls = [];
  const get = async (path) => {
    calls.push(path);
    if (path.startsWith("/pulls/1/files")) return path.endsWith("page=1") ? names(0, 100) : path.endsWith("page=2") ? names(100, 30) : [];
    if (path.startsWith("/pulls/2/files")) throw new Error("GitHub 502");
    return names(0, 2);
  };
  const prs = [{ number: 1, head: "r7-a" }, { number: 2, head: "r7-b" }, { number: 3, head: "r7-c" }, { number: 4, head: "r9-x" }];
  await loadPrFiles(prs, get);
  assert.equal(prs[0].files.length, 130, "both pages are read");
  assert.equal(prs[1].files, undefined, "failed PR is skipped, not fatal");
  assert.equal(prs[3].files, undefined, "single-PR task is not fetched");
  assert.deepEqual(duplicatePrGroups(prs), [["7", [1, 3]]], "skipped PR is never a duplicate");
});

test("a PR at the 3000-file API cap has truncated data and is never a duplicate", async () => {
  const pages = (n) => async (path) => {
    const page = Number(/&page=(\d+)/.exec(path)[1]);
    const from = (page - 1) * 100;
    return Array.from({ length: Math.max(0, Math.min(100, n - from)) }, (_, i) => ({ filename: `f${from + i}` }));
  };
  for (const [n, known] of [[2999, true], [3000, false], [3001, false]]) {
    const prs = [{ number: 1, head: "r7-a" }, { number: 2, head: "r7-b" }];
    await loadPrFiles(prs, pages(n));
    assert.equal(prs[0].files !== undefined, known, `${n} files`);
  }
});
