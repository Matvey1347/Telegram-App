import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { contextLine, coordinatorContext, COORDINATOR_CONTEXT_LIMIT, overLimitCoordinators } from "./coordinator-context.mjs";
import { claudeSessions } from "./usage-collect.mjs";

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
  assert.match(contextLine(overLimitCoordinators([row(coord, 300_000)], { now })), /300k > 200k.*COORDINATOR_HANDOFF/);
});

test("model changes do not trigger handoff from an older prompt", () => {
  const dir = mkdtempSync(join(tmpdir(), "coordinator-context-"));
  try {
    const message = (id, model, input, timestamp) => ({
      type: "assistant", cwd: coord, timestamp,
      message: { id, model, usage: { input_tokens: input, output_tokens: 10 } },
    });
    writeFileSync(join(dir, "session.jsonl"), [
      message("a", "claude-opus-5-5", 300_000, "2026-12-14T10:00:00Z"),
      message("b", "claude-sonnet-5-5", 20_000, "2026-12-14T11:00:00Z"),
    ].map(JSON.stringify).join("\n"));
    const spend = claudeSessions(dir, now - 86_400_000);
    assert.equal(spend.length, 2);
    assert.equal(spend.find((s) => s.model === "claude-opus-5-5").inputTokens, 300_000);
    assert.equal(spend.find((s) => s.model === "claude-sonnet-5-5").context, 20_000);
    assert.deepEqual(coordinatorContext({ projectsDir: dir, now }).over, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
