import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

test("CI runs the agent tests once through the tooling suite", () => {
  const { scripts } = JSON.parse(read("package.json"));
  const commands = read(".github/workflows/ci.yml")
    .split("\n")
    .flatMap((line) => line.match(/^\s*- run: (.+)$/)?.[1] ?? []);
  const expanded = commands.map((command) =>
    command === "pnpm test:tooling" ? scripts["test:tooling"] : command);
  const agentSuiteRuns = expanded.filter((command) =>
    command.split(/\s+/).includes("tools/agents/*.test.mjs"));
  assert.equal(agentSuiteRuns.length, 1);
});
