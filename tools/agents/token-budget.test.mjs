import assert from "node:assert/strict";
import { test } from "node:test";
import { closedRows, overBudget, parseBudget, summarizeBudget, taskBudget, weekStart, weeklyTrend } from "./token-budget.mjs";
import { attribute } from "./usage-collect.mjs";

const closed = (id, lastAt, tokens, extra = {}) => [
  { id, title: `T${id}`, status: "done" },
  { tokens, inputTokens: Math.round(tokens * 0.9), outputTokens: Math.round(tokens * 0.1), usd: tokens / 1000, lastAt, sessions: 2, ...extra },
];
const build = (rows, extraTasks = []) => ({
  tasks: [...rows.map(([t]) => t), ...extraTasks],
  perTask: Object.fromEntries(rows.map(([t, s]) => [t.id, s])),
});

test("weekStart is the Monday of the UTC week", () => {
  assert.equal(weekStart("2026-12-13T23:00:00Z"), "2026-12-07"); // Sunday
  assert.equal(weekStart("2026-12-14T00:00:00Z"), "2026-12-14"); // Monday
});

test("trend averages tokens, dollars and read/write share per closed task by week", () => {
  const { tasks, perTask } = build([
    closed(1, "2026-12-01T10:00:00Z", 1_000_000),
    closed(2, "2026-12-03T10:00:00Z", 3_000_000),
    closed(3, "2026-12-09T10:00:00Z", 1_000_000),
  ]);
  tasks.push({ id: 4, status: "in_progress" }); // open tasks never enter the trend
  perTask[4] = { tokens: 9e9, lastAt: "2026-12-10T00:00:00Z" };
  const trend = weeklyTrend(tasks, perTask);
  assert.deepEqual(trend.map((w) => [w.week, w.tasks, w.tokensPerTask]), [["2026-11-30", 2, 2_000_000], ["2026-12-07", 1, 1_000_000]]);
  assert.equal(trend[0].usdPerTask, 2000);
  assert.equal(trend[0].inputShare, 0.9);
  assert.equal(trend[0].outputShare, 0.1);
});

test("default budget is median of the last 10 closed tasks x1.5, own tokenBudget wins", () => {
  const rows = Array.from({ length: 12 }, (_, i) => closed(i + 1, `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z`, i < 2 ? 50_000_000 : 1_000_000 + i * 1000));
  const { tasks, perTask } = build(rows);
  const rowsClosed = closedRows(tasks, perTask);
  const b = taskBudget({ id: 99 }, rowsClosed);
  assert.equal(b.tokens, Math.round(1_006_500 * 1.5)); // oldest two outliers fall out of the window
  assert.equal(taskBudget({ id: 99, tokenBudget: 777 }, rowsClosed).tokens, 777);
  assert.equal(taskBudget({ id: 99 }, []), null);
});

test("over-budget flags carry the reason: reading share, sessions, review share", () => {
  const rows = Array.from({ length: 5 }, (_, i) => closed(i + 1, `2026-12-0${i + 1}T00:00:00Z`, 1_000_000));
  const { tasks, perTask } = build(rows, [
    { id: 10, title: "Heavy", status: "in_progress" },
    { id: 11, title: "Fine", status: "in_progress" },
    { id: 12, title: "Own", status: "in_progress", tokenBudget: 100 },
    { id: 13, title: "Not started", status: "queued" },
  ]);
  perTask[10] = { tokens: 4_000_000, inputTokens: 3_950_000, outputTokens: 50_000, usd: 10, usdReview: 5, sessions: 9, lastAt: "2026-12-08T00:00:00Z" };
  perTask[11] = { tokens: 1_400_000, inputTokens: 1_000_000, outputTokens: 400_000, usd: 1, lastAt: "2026-12-08T00:00:00Z" };
  perTask[12] = { tokens: 500, inputTokens: 400, outputTokens: 100, usd: 0, lastAt: "2026-12-08T00:00:00Z" };
  perTask[13] = { tokens: 9e9, lastAt: "2026-12-08T00:00:00Z" };
  const flags = overBudget(tasks, perTask);
  assert.deepEqual(flags.map((f) => f.id), [12, 10]); // sorted by overrun, queued and in-budget skipped
  const heavy = flags.find((f) => f.id === 10);
  assert.equal(heavy.budget, 1_500_000);
  assert.match(heavy.reason, /input share 98.8% vs 90% typical/);
  assert.match(heavy.reason, /9 agent sessions/);
  assert.match(heavy.reason, /50% spent on review/);
  assert.match(flags.find((f) => f.id === 12).reason, /task/);
  assert.equal(summarizeBudget(tasks, perTask).overBudget.length, 2);
});

test("attribute splits tokens into input (incl. cache) and output per task", () => {
  const wt = "/Users/x/.t3/worktrees/Telegram-App/r1-a-0123456789abcdef";
  const spend = [
    { provider: "claude", account: "claude", cwd: wt, at: "2026-12-10T00:00:00Z", tokens: 100, inputTokens: 90, outputTokens: 10, weighted: 1, usd: 1 },
    { provider: "codex", account: "c", cwd: wt, at: "2026-12-10T00:00:00Z", tokens: 50, weighted: 1, usd: 1 },
  ];
  const { perTask } = attribute({ accounts: [], spend, tasks: [{ id: 1, links: "" }] });
  assert.equal(perTask[1].inputTokens, 90); // legacy tokens still count towards spend, but their split is unknown
  assert.equal(perTask[1].tokens, 150);
  assert.equal(perTask[1].outputTokens, 10);
});

test("no budget flags without enough closed history, done tasks are not flagged", () => {
  const { tasks, perTask } = build([closed(1, "2026-12-01T00:00:00Z", 1000), closed(2, "2026-12-02T00:00:00Z", 1000)]);
  tasks.push({ id: 5, title: "Open", status: "in_progress" });
  perTask[5] = { tokens: 9e9, lastAt: "2026-12-05T00:00:00Z" };
  assert.deepEqual(overBudget(tasks, perTask), []); // 2 closed < MIN_SAMPLE
  assert.deepEqual(overBudget([{ id: 5, title: "Open", status: "in_progress" }], perTask), []); // empty history
  const more = build([1, 2, 3].map((i) => closed(i, `2026-12-0${i}T00:00:00Z`, 1_000_000)));
  more.tasks.push({ id: 7, title: "Closed big", status: "done" });
  more.perTask[7] = { tokens: 9e9, lastAt: "2026-12-05T00:00:00Z" };
  assert.deepEqual(overBudget(more.tasks, more.perTask), []);
});

test("closed tasks without lastAt are excluded; legacy rows have unknown share", () => {
  const { tasks, perTask } = build([closed(1, "2026-12-01T00:00:00Z", 1000)]);
  tasks.push({ id: 2, status: "done" });
  perTask[2] = { tokens: 500, lastAt: null };
  tasks.push({ id: 3, status: "done" });
  perTask[3] = { tokens: 2000, lastAt: "2026-12-02T00:00:00Z" }; // legacy: no input/output split
  assert.deepEqual(closedRows(tasks, perTask).map(({ t }) => t.id), [1, 3]);
  const [week] = weeklyTrend([{ id: 3, status: "done" }], { 3: perTask[3] });
  assert.equal(week.inputShare, null);
});

test("tokenBudget accepts plain numbers, 2e6, 2M and 500k; garbage is ignored", () => {
  assert.equal(parseBudget(2000000), 2e6);
  assert.equal(parseBudget("2e6"), 2e6);
  assert.equal(parseBudget("2M"), 2e6);
  assert.equal(parseBudget("500k"), 5e5);
  assert.equal(parseBudget("lots"), null);
  assert.equal(parseBudget("1e999"), null);
});
