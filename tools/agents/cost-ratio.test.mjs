import assert from "node:assert/strict";
import { test } from "node:test";
import { costFlags, costRatio, overBudget, proposeSavingTask } from "./cost-ratio.mjs";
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
