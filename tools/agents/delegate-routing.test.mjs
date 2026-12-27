import assert from "node:assert/strict";
import test from "node:test";
import { attempt, candidateOptions, routeCandidates } from "./delegate.mjs";

const models = (o) => routeCandidates(o).map((c) => c.model);

test("pace blocks ordinary Claude launches and keeps it as critical and review fallback", () => {
  const pace = { allowedPct: 60, slackPct: 3, targetPct: 87, usedPct: 65 };
  assert.ok(routeCandidates({ tier: "standard", kind: "ui", pace }).every(c => c.family === "codex"));
  for (const tier of ["critical", "review"]) {
    const list = routeCandidates({ tier, author: "codex", prefer: "claude", pace });
    assert.equal(list[0].family, "codex");
    assert.ok(list.some(c => c.family === "claude"));
  }
  assert.ok(routeCandidates({ tier: "standard", kind: "ui", pace: { ...pace, usedPct: 88, allowedPct: 86 } }).every(c => c.family === "codex"));
  assert.equal(routeCandidates({ tier: "standard", kind: "ui", pace: { ...pace, usedPct: 62 } })[0].family, "codex");
});

test("no tier ever routes to Sonnet or Fable (owner, 2026-12-25)", () => {
  for (const tier of ["quick", "standard", "complex", "critical", "review"])
    for (const author of ["claude", "codex"])
      assert.ok(!models({ tier, author }).some((m) => /sonnet|fable/.test(m)), tier);
});

test("reviews never use Sol; critical starts on Terra and Opus and keeps Sol last", () => {
  for (const critical of [false, true])
    assert.ok(!models({ tier: "review", author: "claude", critical }).includes("gpt-6.2-sol"));
  const list = models({ tier: "critical" });
  assert.deepEqual([list[0], list[1]], ["gpt-6.1-terra", "claude-opus-5-6"]);
  assert.equal(list.at(-1), "gpt-6.2-sol");
});

test("standard and quick stay on cheap models", () => {
  for (const kind of [undefined, "ui", "backend", "tests", "refactor", "migration", "verify"]) {
    for (const prefer of [undefined, "claude", "codex"]) {
      assert.deepEqual(routeCandidates({ tier: "standard", kind, prefer }).map(({ model, option }) => [model, option]), [
        ["gpt-6.1-terra", "reasoningEffort=medium"], ["claude-opus-5-6", "effort=medium"],
      ]);
    }
  }
  assert.equal(models({ tier: "quick" })[0], "gpt-6-luna");
  assert.equal(models({ tier: "standard", kind: "backend" })[0], "gpt-6.1-terra");
});

test("default service tier is scoped to confirmed instance and model pairs", () => {
  const codex = routeCandidates({ tier: "complex" })[0];
  const config = { codexDefaultServiceTierModels: { confirmed: ["gpt-6.1-terra"] } };
  assert.deepEqual(candidateOptions(codex, "confirmed", config), ["reasoningEffort=high", "serviceTier=default"]);
  assert.deepEqual(candidateOptions(codex, "other", config), ["reasoningEffort=high"]);
  assert.deepEqual(candidateOptions(codex, "confirmed", {}), ["reasoningEffort=high"]);
  assert.deepEqual(candidateOptions({ ...codex, model: "gpt-6-luna" }, "confirmed", config), ["reasoningEffort=high"]);
  assert.deepEqual(candidateOptions(codex, "confirmed", { codexDefaultServiceTierInstances: ["confirmed"] }), ["reasoningEffort=high"]);
  assert.deepEqual(candidateOptions({ family: "claude", option: "effort=low" }, "confirmed", config), ["effort=low"]);
});

test("launch passes options as separate CLI arguments only for an allowed pair", () => {
  const candidate = routeCandidates({ tier: "complex" })[0];
  const config = { codexDefaultServiceTierModels: { codex_2: ["gpt-6.1-terra"] } };
  const opts = { project: ".", message: "test", wait: true, noReport: true };
  const calls = [];
  const run = (args) => { calls.push(args); return { stdout: "{}", status: 0 }; };
  attempt(candidate, "codex_2", opts, config, run);
  attempt({ ...candidate, model: "gpt-6-luna" }, "codex_2", opts, config, run);
  assert.deepEqual(calls[0], ["thread", "start", ".", "-", "--provider", "codex_2", "--model", "gpt-6.1-terra", "--option", "reasoningEffort=high", "--option", "serviceTier=default", "--json", "--wait"]);
  assert.deepEqual(calls[1], ["thread", "start", ".", "-", "--provider", "codex_2", "--model", "gpt-6-luna", "--option", "reasoningEffort=high", "--json", "--wait"]);
});

test("review preserves provider separation and critical escalation", () => {
  for (const critical of [false, true]) {
    const effort = critical ? "high" : "medium";
    for (const author of ["claude", "codex"]) {
      const terra = ["gpt-6.1-terra", `reasoningEffort=${effort}`];
      const opus = ["claude-opus-5-6", `effort=${effort}`];
      assert.deepEqual(routeCandidates({ tier: "review", author, critical }).map(({ model, option }) => [model, option]),
        author === "claude" ? [terra, opus] : [opus, terra]);
    }
  }
});

test("claudeReviewOnly sends every review to Claude, whoever wrote the change", () => {
  for (const author of ["claude", "codex"])
    for (const critical of [false, true])
      for (const pace of [undefined, { usedPct: 90, allowedPct: 50, targetPct: 95, slackPct: 1 }])
        for (const request of [{ tier: "review" }, { tier: "standard", kind: "review" }])
          assert.deepEqual(routeCandidates({ ...request, author, critical, pace, prefer: "codex", claudeReview: true }).map((c) => c.family).filter((f) => f !== "claude"), []);
  assert.ok(routeCandidates({ tier: "review", author: "claude" }).some((c) => c.family === "codex"));
  assert.ok(routeCandidates({ tier: "standard", claudeReview: true }).some((c) => c.family === "codex"));
});

test("Astra trial requires a live Pro quota and stays within the daily cap", () => {
  const instance = "codex_c9c70ba7-d7aa-47ac-bc81-af2b0333728e";
  const trial = { enabled: true, model: "gpt-6.3-astra", effort: "medium", tiers: ["complex", "critical"], maxStartsPerDay: 3, minFreeWeeklyPct: 15 };
  const now = new Date("2026-12-17T12:00:00Z");
  const reading = { quotaSource: "codex-app-server-read", observedAt: now.toISOString(), plan: "pro", weeklyPct: 85 };
  const opts = { tier: "complex", trial, instance, reading, starts: [], now };
  assert.equal(routeCandidates(opts)[0].model, "gpt-6.3-astra");
  assert.equal(routeCandidates({ ...opts, reading: { ...reading, plan: "prolite" } })[0].model, "gpt-6.3-astra");
  for (const change of [
    { trial: { ...trial, enabled: false } }, { reading: { ...reading, weeklyPct: 86 } },
    { reading: { ...reading, plan: "plus" } }, { instance: "another" },
    { starts: [now.toISOString(), now.toISOString(), now.toISOString()] },
  ]) assert.equal(routeCandidates({ ...opts, ...change })[0].model, "gpt-6.1-terra");
});
