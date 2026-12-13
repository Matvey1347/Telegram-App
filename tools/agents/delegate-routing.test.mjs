import assert from "node:assert/strict";
import test from "node:test";
import { candidateOptions, routeCandidates } from "./delegate.mjs";

const models = (o) => routeCandidates(o).map((c) => c.model);

test("review defaults to a cheap Claude reviewer, Opus only when critical", () => {
  assert.ok(!models({ tier: "review", author: "claude" }).includes("claude-opus-5-5"));
  assert.ok(models({ tier: "review", author: "claude", critical: true }).includes("claude-opus-5-5"));
});

test("complex no longer starts on Fable or Opus; critical does", () => {
  const complex = models({ tier: "complex" });
  assert.ok(!complex.includes("claude-fable-5-2") && !complex.includes("claude-opus-5-5"));
  assert.equal(models({ tier: "critical" })[0], "gpt-6.2-sol");
});

test("standard and quick stay on cheap models", () => {
  assert.ok(models({ tier: "standard", kind: "ui" })[0] === "claude-sonnet-5-5");
  assert.equal(models({ tier: "quick" })[0], "gpt-6.1-luna");
  assert.equal(models({ tier: "standard", kind: "backend" })[0], "gpt-6.1-terra");
});

 test("default service tier is explicit and scoped to confirmed Codex instances", () => {
  const codex = routeCandidates({ tier: "quick" })[0];
  const config = { codexDefaultServiceTierInstances: ["confirmed"] };
  assert.deepEqual(candidateOptions(codex, "confirmed", config), ["reasoningEffort=low", "serviceTier=default"]);
  assert.deepEqual(candidateOptions(codex, "other", config), ["reasoningEffort=low"]);
  assert.deepEqual(candidateOptions(codex, "confirmed", {}), ["reasoningEffort=low"]);
  assert.deepEqual(candidateOptions({ family: "claude", option: "effort=low" }, "confirmed", config), ["effort=low"]);
});

test("review preserves provider separation and critical escalation", () => {
  assert.equal(models({ tier: "review", author: "claude" })[0], "gpt-6.1-terra");
  assert.equal(models({ tier: "review", author: "claude", critical: true })[0], "gpt-6.2-sol");
  assert.equal(models({ tier: "review", author: "codex" })[0], "claude-sonnet-5-5");
});
