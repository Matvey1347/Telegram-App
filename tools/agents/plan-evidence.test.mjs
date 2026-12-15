import assert from "node:assert/strict";
import { test } from "node:test";
import { median, planEvidence, renderPlanEvidence } from "./plan-evidence.mjs";

const task = (id, extra = {}) => ({ id, title: `T${id}`, status: "done", estimate: 3, depends: [], links: "", body: "", ...extra });
const row = (usd, models) => ({ usd, models });

test("median of an even and odd list", () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
});

test("task without plan and plan_model is reported as missing data, not as passed", () => {
  const tasks = [task(1), task(2), task(3), task(4, { status: "accepting" })];
  const state = { perTask: { 1: row(10, { "claude-sonnet-5-5": 10 }), 2: row(20, {}), 3: row(30, {}), 4: row(5, { "claude-sonnet-5-5": 5 }) } };
  const [r] = planEvidence(tasks, state, [4], { planExists: () => false });
  assert.equal(r.criteria.planOnce.ok, null);
  assert.match(r.criteria.planOnce.note, /plan.*plan_model/);
  assert.equal(r.criteria.belowMedian.ok, true);
  assert.equal(r.ok, false);
});

test("passes only with a strong-model plan, cheap code models and spend below the median", () => {
  const tasks = [task(1), task(2), task(3), task(9, { plan: "docs/plans/x.md", plan_model: "claude-opus-5-5" })];
  const state = { perTask: { 1: row(10, {}), 2: row(20, {}), 3: row(30, {}), 9: row(8, { "claude-opus-5-5": 3, "claude-sonnet-5-5": 4, "claude-haiku-5-5": 1 }) } };
  const [r] = planEvidence(tasks, state, [9], { planExists: () => true });
  assert.equal(r.ok, true);
  assert.equal(r.median, 20);
  assert.deepEqual(r.comparable, [1, 2, 3]);
  assert.equal(r.criteria.codeCheap.ok, true);
});

test("codex executor or spend above median fails the criteria", () => {
  const tasks = [task(1), task(2), task(9, { plan: "p.md", plan_model: "claude-opus-5-5" })];
  const state = { perTask: { 1: row(10, {}), 2: row(12, {}), 9: row(40, { "claude-opus-5-5": 5, "gpt-6.2-sol": 35 }) } };
  const [r] = planEvidence(tasks, state, [9], { planExists: () => true });
  assert.equal(r.criteria.codeCheap.ok, false);
  assert.equal(r.criteria.belowMedian.ok, false);
  assert.equal(r.ok, false);
});

test("a cheap plan model fails planOnce; missing plan file fails it too", () => {
  const tasks = [task(9, { plan: "p.md", plan_model: "claude-haiku-5-5" })];
  const state = { perTask: { 9: row(1, { "claude-haiku-5-5": 1 }) } };
  assert.equal(planEvidence(tasks, state, [9], { planExists: () => true })[0].criteria.planOnce.ok, false);
  const t2 = [task(9, { plan: "p.md", plan_model: "claude-opus-5-5" })];
  assert.equal(planEvidence(t2, state, [9], { planExists: () => false })[0].criteria.planOnce.ok, false);
});

test("no comparable past tasks means no median and the criterion is unproven", () => {
  const tasks = [task(9, { plan: "p.md", plan_model: "claude-opus-5-5" })];
  const state = { perTask: { 9: row(1, { "claude-opus-5-5": 1 }) } };
  const [r] = planEvidence(tasks, state, [9], { planExists: () => true });
  assert.equal(r.median, null);
  assert.equal(r.criteria.belowMedian.ok, null);
});

test("render lists every criterion with a verdict", () => {
  const tasks = [task(1), task(9, { plan: "p.md", plan_model: "claude-opus-5-5" })];
  const state = { perTask: { 1: row(10, {}), 9: row(2, { "claude-opus-5-5": 1, "claude-sonnet-5-5": 1 }) } };
  const text = renderPlanEvidence(planEvidence(tasks, state, [9], { planExists: () => true }));
  assert.match(text, /#9/);
  assert.match(text, /план один раз сильной моделью: да/);
  assert.match(text, /медиана \$10/);
});
