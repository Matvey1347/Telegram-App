import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import {
  extractVerifyBrief,
  routeCandidates,
  withVerifyBrief,
  attempt,
  withPlan,
} from "./delegate.mjs";

test("verify kind routes to the standard tier, Claude Sonnet first", () => {
  const list = routeCandidates({ tier: "standard", kind: "verify" });
  assert.equal(list[0].model, "claude-sonnet-5-5");
  assert.ok(list.every((c) => !c.model.includes("opus")));
});

test("executor receives the supplied plan without a conflicting request to replan", () => {
  let prompt;
  attempt({ family: "claude", model: "sonnet", option: "effort=low" }, "test", {
    project: ".", message: "Implement task", plan: "Files: a.mjs\nTests: a.test.mjs", wait: true,
  }, {}, (_args, input) => { prompt = input; return { stdout: "{}", status: 0 }; });
  assert.match(prompt, /Files: a\.mjs/);
  assert.match(prompt, /не создавай новый план/);
  assert.doesNotMatch(prompt, /1\. Сначала план:/);
  assert.equal(withPlan("task", undefined), "task");
  assert.throws(() => withPlan("task", "  "), /empty/);
});

test("CLI rejects a missing plan file before starting a thread", () => {
  const result = spawnSync(process.execPath, ["tools/agents/delegate.mjs", "run", "--plan", "/nonexistent/plan.md", "task"], { encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /ENOENT/);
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
