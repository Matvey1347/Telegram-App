import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  extractVerifyBrief,
  attempt,
  parseArgs,
  routeCandidates,
  withVerifyBrief,
} from "./delegate.mjs";

test("verify kind routes to the standard tier, Claude Sonnet first", () => {
  const list = routeCandidates({ tier: "standard", kind: "verify" });
  assert.equal(list[0].model, "claude-sonnet-5-5");
  assert.ok(list.every((c) => !c.model.includes("opus")));
});

test("--plan reads a nonempty file and rejects missing or empty plans", () => {
  const dir = mkdtempSync(join(tmpdir(), "delegate-plan-"));
  try {
    const path = join(dir, "plan.md");
    writeFileSync(path, "Файлы: пример\n");
    assert.equal(parseArgs(["--plan", path, "work"]).plan, "Файлы: пример");
    writeFileSync(path, "\n");
    assert.throws(() => parseArgs(["--plan", path]), /empty/);
    assert.throws(() => parseArgs(["--plan"]), /requires a file/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a planned implementation is sent once and only routes to Haiku or Sonnet", () => {
  const opts = { tier: "complex", kind: "backend", plan: "Files: src/example.ts", message: "Implement", project: ".", wait: true };
  assert.deepEqual(routeCandidates(opts).map((c) => c.model), ["claude-haiku-5-5", "claude-sonnet-5-5"]);
  let prompt;
  attempt(routeCandidates(opts)[0], "claude", opts, {}, (_args, input) => {
    prompt = input;
    return { status: 0, stdout: "{}" };
  });
  assert.equal(prompt.split(opts.plan).length - 1, 1);
  assert.match(prompt, /не перечитывай уже изложенное/);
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
