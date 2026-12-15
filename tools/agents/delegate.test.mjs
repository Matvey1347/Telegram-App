import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  attempt,
  extractVerifyBrief,
  parseArgs,
  plannedCandidates,
  routeCandidates,
  withVerifyBrief,
} from "./delegate.mjs";

test("plan survives a separate checkout and restricts execution to cheap Claude models", () => {
  const dir = mkdtempSync(join(tmpdir(), "delegate-plan-"));
  try {
    const path = join(dir, "plan.md");
    writeFileSync(path, "Файлы: a.mjs\nШаги: изменить a\nТесты: a.test.mjs\nНе делать: b");
    const opts = { ...parseArgs(["--plan", path, "--kind", "backend", "work"]), wait: true, noReport: true };
    rmSync(dir, { recursive: true, force: true });
    assert.deepEqual(plannedCandidates(opts).map(c => c.model), ["claude-haiku-5-5", "claude-sonnet-5-5"]);
    let message;
    attempt(plannedCandidates(opts)[0], "claude", opts, {}, (args, input) => {
      message = input;
      return { stdout: "{}", status: 0 };
    });
    assert.match(message, /Файлы: a\.mjs/);
    assert.match(message, /Используй приложенный план/);
    assert.doesNotMatch(message, /1\. Сначала план:/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("missing and empty plans fail before a thread can start", () => {
  assert.throws(() => parseArgs(["--plan"]), /requires a file/);
  assert.throws(() => parseArgs(["--plan", "/nonexistent/plan.md"]));
  const dir = mkdtempSync(join(tmpdir(), "delegate-plan-"));
  try {
    const path = join(dir, "empty.md");
    writeFileSync(path, " \n");
    assert.throws(() => parseArgs(["--plan", path]), /empty/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("verify kind routes to the standard tier, Codex Terra first with Sonnet fallback", () => {
  const list = routeCandidates({ tier: "standard", kind: "verify" });
  assert.equal(list[0].model, "gpt-6.1-terra");
  assert.equal(list[1].model, "claude-sonnet-5-5");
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

test("critical tier starts on Terra and Sonnet; Sol is the last resort", () => {
  const list = routeCandidates({ tier: "critical", kind: "backend" });
  assert.equal(list[0].model, "gpt-6.1-terra");
  assert.equal(list[1].model, "claude-sonnet-5-5");
  assert.equal(list.at(-1).model, "gpt-6.2-sol");
});

test("critical review uses Terra high and Sonnet high, never Sol or Opus", () => {
  for (const author of ["claude", "codex"]) {
    const list = routeCandidates({ tier: "review", kind: "backend", author, critical: true });
    assert.ok(list.every((c) => c.model !== "gpt-6.2-sol" && !c.model.includes("opus")));
  }
});
