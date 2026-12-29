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
  assert.doesNotMatch(p.text, /COST_OPTIMIZER_PLAN|оптимизатор/i);
  assert.match(p.text, /^---\nid: 8\ntitle: Экономия:/);
  assert.equal(proposeSavingTask(tasks, state(10, 100)), null);
  assert.equal(proposeSavingTask([...tasks, task(8, { title: p.title })], state(100, 100)), null);
});

test("unassigned fix worktrees count as development spend", () => {
  const r = costRatio({ coordination: { usd: 50 }, unassignedDev: { usd: 50 }, perTask: { 1: { usd: 100 } } });
  assert.equal(r.devUsd, 150);
});

test("the last days are shown beside the whole history, which hides the effect of a measure", () => {
  const { flags } = costFlags([], { ...state(100, 1000), recent: { days: 7, coordUsd: 51, devUsd: 100 } });
  assert.match(flags[0], /Координация 10% от разработки/);
  assert.match(flags[1], /За 7 дней: 51% \(\$51 из \$100, порог 25%\): превышен/);
  assert.equal(costFlags([], state(100, 1000)).flags.length, 1, "older saved state has no recent figures");
  assert.equal(costFlags([], { ...state(100, 1000), recent: { days: 7, coordUsd: 5, devUsd: 0 } }).flags.length, 1);
});
