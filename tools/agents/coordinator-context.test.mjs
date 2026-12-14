import assert from "node:assert/strict";
import { test } from "node:test";
import { contextLine, COORDINATOR_CONTEXT_LIMIT, overLimitCoordinators } from "./coordinator-context.mjs";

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

test("checks the latest Codex request, not cumulative tokens or later activity", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { coordinatorContext } = await import("./coordinator-context.mjs");
  const dir = mkdtempSync(join(tmpdir(), "coord-context-"));
  try {
    const sessionsDir = join(dir, "codex");
    mkdirSync(sessionsDir);
    const session = (cwd, at, context, later = at) => [
      { type: "session_meta", timestamp: at, payload: { cwd } },
      { type: "turn_context", payload: { model: "gpt-6.2-sol" } },
      { type: "event_msg", timestamp: at, payload: { info: { total_token_usage: { input_tokens: 900000, output_tokens: 1 }, last_token_usage: { input_tokens: context, cached_input_tokens: 100000 } } } },
      { type: "event_msg", timestamp: later, payload: {} },
    ].map(JSON.stringify).join("\n");
    writeFileSync(join(sessionsDir, "active.jsonl"), session(coord, "2026-12-14T11:00:00Z", 250000));
    writeFileSync(join(sessionsDir, "small.jsonl"), session(coord, "2026-12-14T11:00:00Z", 100000));
    writeFileSync(join(sessionsDir, "worker.jsonl"), session(worker, "2026-12-14T11:00:00Z", 300000));
    writeFileSync(join(sessionsDir, "stale.jsonl"), session(coord, "2026-12-10T11:00:00Z", 300000, "2026-12-14T11:00:00Z"));
    const result = coordinatorContext({ projectsDir: join(dir, "missing"), sessionsDir, now });
    assert.deepEqual(result.over.map((item) => item.context), [250000]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
