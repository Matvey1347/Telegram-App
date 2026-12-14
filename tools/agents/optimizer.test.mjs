import assert from "node:assert/strict";
import { test } from "node:test";
import { QUIET_MS, buildReport, shouldSend } from "./optimizer.mjs";
import { attribute, classifyCwd } from "./usage-collect.mjs";

const usage = (coord, dev) => ({ coordination: { usd: coord }, perTask: { 1: { usd: dev } } });

test("report flags coordination over 25%, duplicate PRs, stopped threads and a stale CI queue", () => {
  const r = buildReport({
    usage: usage(50, 100),
    prs: [{ number: 1, head: "r7-build-a" }, { number: 2, head: "r7-build-b" }, { number: 3, head: "r8-x" }],
    ciQueued: 14, ciSuperseded: 3,
    dispatchLines: ['{"reason":"ok","stopped":["R100 768m"]}', '{"reason":"limits"}', "not json"],
    exhausted: { codex_2: Date.parse("2026-12-15T10:00:00Z") }, now: Date.parse("2026-12-14T22:00:00Z"),
  });
  assert.equal(r.actionable, true);
  assert.match(r.text, /Координация 50%.*превышен/);
  assert.match(r.text, /Несколько открытых PR.*#7: PR 1, PR 2/);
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
