import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextLine, coordinatorContext, COORDINATOR_CONTEXT_LIMIT, overLimitCoordinators } from "./coordinator-context.mjs";

const now = Date.parse("2026-12-14T12:00:00Z");
const row = (cwd, context, at = "2026-12-14T11:00:00Z") => ({ cwd, context, at, model: "claude-sonnet-5-5" });
const coord = "/Users/u/Documents/Telegram-App";
const worker = "/Users/u/.t3/worktrees/Telegram-App/r103-fix-abc-0123456789abcdef";

test("flags only active coordinator sessions over the limit, largest first", () => {
  const over = overLimitCoordinators([
    row(coord, 250_000), row(coord, 400_000), row(coord, 100_000), row(worker, 900_000),
    row(coord, 500_000, "2026-12-10T00:00:00Z"),
  ], { now });
  assert.deepEqual(over.map((o) => o.context), [400_000, 250_000]);
});

test("boundary: exactly at the limit is fine; line tells how to react", () => {
  assert.equal(overLimitCoordinators([row(coord, COORDINATOR_CONTEXT_LIMIT)], { now }).length, 0);
  assert.match(contextLine([]), /в норме/);
  assert.match(contextLine(overLimitCoordinators([row(coord, 300_000)], { now })), /300k > 150k.*COORDINATOR_HANDOFF/);
});

test("only the latest request in each session determines context after a model switch", () => {
  const dir = mkdtempSync(join(tmpdir(), "coordinator-context-"));
  const request = (id, model, input, timestamp) => JSON.stringify({
    type: "assistant", cwd: coord, timestamp,
    message: { id, model, usage: { input_tokens: input, output_tokens: 1 } },
  });
  try {
    const file = join(dir, "session.jsonl");
    const old = request("1", "claude-opus-4-6", 300_000, "2026-12-14T10:00:00Z");
    const latest = request("2", "claude-sonnet-4-6", 10_000, "2026-12-14T11:00:00Z");
    writeFileSync(file, `${old}\n${latest}\n`);
    assert.equal(coordinatorContext({ projectsDir: dir, now }).over.length, 0);
    writeFileSync(file, `${latest}\n${request("3", "claude-opus-4-6", 300_000, "2026-12-14T11:30:00Z")}\n`);
    assert.equal(coordinatorContext({ projectsDir: dir, now }).over.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
