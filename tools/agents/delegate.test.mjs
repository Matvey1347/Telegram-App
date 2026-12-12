import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractVerifyBrief,
  routeCandidates,
  withVerifyBrief,
} from "./delegate.mjs";

test("verify kind routes to the standard tier, Claude Sonnet first", () => {
  const list = routeCandidates({ tier: "standard", kind: "verify" });
  assert.equal(list[0].model, "claude-sonnet-5-5");
  assert.ok(list.every((c) => !c.model.includes("opus")));
});

test("verify kind prepends the brief from MULTI_AGENT.md", () => {
  const out = withVerifyBrief("Задача 7, SHA abc", "verify");
  assert.match(out, /Ты проверяющий, не разработчик/);
  assert.match(out, /повтор задачи N/);
  assert.match(out, /Задача 7, SHA abc$/);
});

test("other kinds leave the message untouched", () => {
  assert.equal(withVerifyBrief("x", "backend"), "x");
  assert.equal(withVerifyBrief("x", ""), "x");
});

test("a missing brief fails loudly instead of running without rules", () => {
  assert.equal(extractVerifyBrief("no markers"), null);
  assert.throws(() => withVerifyBrief("x", "verify", () => "nothing"));
});
