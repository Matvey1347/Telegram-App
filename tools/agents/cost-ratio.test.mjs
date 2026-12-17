import assert from "node:assert/strict";
import { test } from "node:test";
import { costActions, costFlags, costRatio, overBudget, proposeSavingTask } from "./cost-ratio.mjs";
import { renderDigest } from "./progress.mjs";
import { buildSnapshot } from "./snapshot.mjs";

const state = (coord, ...dev) => ({ coordination: { usd: coord }, perTask: Object.fromEntries(dev.map((usd, i) => [i + 1, { usd }])) });
const task = (id, extra = {}) => ({ id, title: `T${id}`, project: "nexeloq", stage: 1, status: "queued", order: 1, depends: [], links: "", estimate: 0, body: "", ...extra });

test("ratio is coordination over development, flagged above 25%", () => {
  const ok = costRatio(state(20, 50, 50));
  assert.equal(ok.exceeded, false);
  assert.match(ok.line, /Координация 20% от разработки/);
  const bad = costRatio(state(392, 400));
  assert.equal(bad.exceeded, true);
  assert.match(bad.line, /Координация 98% от разработки \(\$392 из \$400, порог 25%\): превышен/);
});

test("boundary: exactly at the limit is not exceeded; no dev spend is no data", () => {
  assert.equal(costRatio(state(25, 100)).exceeded, false);
  const none = costRatio(state(50));
  assert.equal(none.ratioPct, null);
  assert.equal(none.exceeded, false);
  assert.equal(costFlags([], state(50)).flags.length, 0);
  assert.equal(costRatio(null).ratioPct, null);
});

test("task over its budget is flagged", () => {
  const tasks = [task(1, { budget: 10 }), task(2, { budget: 100 }), task(3)];
  const over = overBudget(tasks, state(0, 30, 30, 30));
  assert.deepEqual(over.map((o) => o.id), [1]);
});

test("optimization identifies the largest active spend and the acceptance queue", () => {
  const tasks = [task(1, { status: "done" }), task(2, { status: "in_progress" }), task(3, { status: "accepting" })];
  const usage = state(100, 90, 20, 10);
  usage.coordination.models = { "claude-opus-5-5": 80, "gpt-6.2-sol": 20 };
  const actions = costActions(tasks, usage);
  assert.match(actions[0], /claude-opus-5-5.*\$80/);
  assert.match(actions[1], /#2.*\$20.*R75/);
  assert.match(actions[2], /В очереди приёмки: 1/);
});

test("digest and site snapshot carry the ratio line", () => {
  const tasks = [task(1)];
  const s = { ...state(100, 100), accounts: [] };
  const { html } = renderDigest({ tasks, usage: [], state: s, now: new Date("2026-12-12T10:00:00Z") });
  assert.match(html, /Координация 100% от разработки/);
  assert.match(buildSnapshot({ tasks, state: s }).plan[0], /Координация 100% от разработки/);
  assert.deepEqual(buildSnapshot({ tasks, state: null }).plan, []);
});

test("breach proposes one saving task, not a second while one is open", () => {
  const tasks = [task(1), task(7)];
  const p = proposeSavingTask(tasks, state(100, 100));
  assert.equal(p.id, 8);
  assert.match(p.text, /^---\nid: 8\ntitle: Экономия:/);
  assert.equal(proposeSavingTask(tasks, state(10, 100)), null);
  assert.equal(proposeSavingTask([...tasks, task(8, { title: p.title })], state(100, 100)), null);
});

test("optimizer report lists top 5 sources and proposals; empty state is explicit", async () => {
  const { optimizerReport } = await import("./cost-ratio.mjs");
  const tasks = Array.from({ length: 7 }, (_, i) => task(i + 1, { status: "in_progress" }));
  const st = { coordination: { usd: 300, models: { opus: 250, haiku: 50 } }, perTask: Object.fromEntries(tasks.map((t) => [t.id, { usd: t.id * 10 }])) };
  const r = optimizerReport(tasks, st, { now: new Date("2026-12-14T00:00:00Z") });
  assert.equal(r.sources.length, 5);
  assert.equal(r.sources[0].name, "координация · opus");
  assert.match(r.text, /^# Отчёт оптимизатора 2026-12-14/);
  assert.match(r.text, /Координация \d+% от разработки/);
  assert.match(optimizerReport([], null).text, /Нет данных о расходах/);
});

test("optimizer.md report is not parsed as a task", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { loadTasks } = await import("./progress.mjs");
  const dir = mkdtempSync(join(tmpdir(), "tasks-"));
  writeFileSync(join(dir, "1-a.md"), "---\nid: 1\ntitle: A\nproject: nexeloq\nstage: 1\nstatus: queued\norder: 1\n---\nx\n");
  writeFileSync(join(dir, "optimizer.md"), "# Отчёт\nбез front matter\n");
  assert.equal(loadTasks(dir).length, 1);
});

test("unassigned fix worktrees count as development spend", () => {
  const r = costRatio({ coordination: { usd: 50 }, unassignedDev: { usd: 50 }, perTask: { 1: { usd: 100 } } });
  assert.equal(r.devUsd, 150);
});
