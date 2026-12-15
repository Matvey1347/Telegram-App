import assert from "node:assert/strict";
import test from "node:test";
import { attempt, candidateOptions, routeCandidates } from "./delegate.mjs";

const models = (o) => routeCandidates(o).map((c) => c.model);

test("reviews never use Opus or Sol, critical ones raise Sonnet and Terra to high", () => {
  for (const critical of [false, true]) {
    const list = models({ tier: "review", author: "claude", critical });
    assert.ok(!list.includes("claude-opus-5-5") && !list.includes("gpt-6.2-sol"));
  }
});

test("complex never starts on Fable or Opus; critical starts on Terra and keeps Sol last", () => {
  const complex = models({ tier: "complex" });
  assert.ok(!complex.includes("claude-fable-5-2") && !complex.includes("claude-opus-5-5"));
  const critical = models({ tier: "critical" });
  assert.deepEqual([critical[0], critical[1]], ["gpt-6.1-terra", "claude-sonnet-5-5"]);
  assert.equal(critical.at(-1), "gpt-6.2-sol");
});

test("standard and quick stay on cheap models", () => {
  assert.ok(models({ tier: "standard", kind: "ui" })[0] === "claude-sonnet-5-5");
  assert.equal(models({ tier: "quick" })[0], "gpt-6.1-luna");
  assert.equal(models({ tier: "standard", kind: "backend" })[0], "gpt-6.1-terra");
});

test("default service tier is scoped to confirmed instance and model pairs", () => {
  const codex = routeCandidates({ tier: "complex" })[0];
  const config = { codexDefaultServiceTierModels: { confirmed: ["gpt-6.1-terra"] } };
  assert.deepEqual(candidateOptions(codex, "confirmed", config), ["reasoningEffort=high", "serviceTier=default"]);
  assert.deepEqual(candidateOptions(codex, "other", config), ["reasoningEffort=high"]);
  assert.deepEqual(candidateOptions(codex, "confirmed", {}), ["reasoningEffort=high"]);
  assert.deepEqual(candidateOptions({ ...codex, model: "gpt-6.1-luna" }, "confirmed", config), ["reasoningEffort=high"]);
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
  attempt({ ...candidate, model: "gpt-6.1-luna" }, "codex_2", opts, config, run);
  assert.deepEqual(calls[0], ["thread", "start", ".", "-", "--provider", "codex_2", "--model", "gpt-6.1-terra", "--option", "reasoningEffort=high", "--option", "serviceTier=default", "--json", "--wait"]);
  assert.deepEqual(calls[1], ["thread", "start", ".", "-", "--provider", "codex_2", "--model", "gpt-6.1-luna", "--option", "reasoningEffort=high", "--json", "--wait"]);
});

test("review preserves provider separation and critical escalation", () => {
  assert.equal(models({ tier: "review", author: "claude" })[0], "gpt-6.1-terra");
  assert.equal(models({ tier: "review", author: "claude", critical: true })[0], "gpt-6.1-terra");
  assert.equal(models({ tier: "review", author: "codex" })[0], "claude-sonnet-5-5");
});
