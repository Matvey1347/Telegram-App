import assert from "node:assert/strict";
import test from "node:test";
import { routeCandidates } from "./delegate.mjs";

const models = (o) => routeCandidates(o).map((c) => c.model);

test("review defaults to a cheap Claude reviewer, Opus only when critical", () => {
  assert.ok(!models({ tier: "review", author: "claude" }).includes("claude-opus-5-5"));
  assert.ok(models({ tier: "review", author: "claude", critical: true }).includes("claude-opus-5-5"));
});

test("complex no longer starts on Fable or Opus; critical does", () => {
  const complex = models({ tier: "complex" });
  assert.ok(!complex.includes("claude-fable-5-2") && !complex.includes("claude-opus-5-5"));
  assert.equal(models({ tier: "critical" })[0], "claude-fable-5-2");
});

test("standard and quick stay on cheap models", () => {
  assert.ok(models({ tier: "standard", kind: "ui" })[0] === "claude-sonnet-5-5");
  assert.ok(models({ tier: "quick" })[0] === "claude-haiku-5-5");
});
