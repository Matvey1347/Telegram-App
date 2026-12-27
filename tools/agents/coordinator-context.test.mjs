import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { contextLimit, contextLine, coordinatorContext, COORDINATOR_CONTEXT_LIMIT, handoffBlock, overLimitCoordinators, withoutCaller } from "./coordinator-context.mjs";
import { classifyCwd } from "./usage-collect.mjs";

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
  assert.match(contextLine(overLimitCoordinators([row(coord, 300_000)], { now })), /300k > 100k.*COORDINATOR_HANDOFF/);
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
    assert.equal(coordinatorContext({ projectsDir: dir, sessionsDir: join(dir, "missing"), now }).over.length, 0);
    writeFileSync(file, `${latest}\n${request("3", "claude-opus-4-6", 300_000, "2026-12-14T11:30:00Z")}\n`);
    assert.equal(coordinatorContext({ projectsDir: dir, sessionsDir: join(dir, "missing"), now }).over.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Codex coordinator uses the last request and its timestamp, not cumulative usage or later events", () => {
  const dir = mkdtempSync(join(tmpdir(), "codex-context-"));
  const event = (type, payload, timestamp) => JSON.stringify({ type, payload, timestamp });
  const meta = event("session_meta", { cwd: coord }, "2026-12-14T09:00:00Z");
  const usage = (input, total, at) => event("event_msg", { info: {
    total_token_usage: { input_tokens: total, output_tokens: 1, total_tokens: total + 1 },
    last_token_usage: { input_tokens: input, cached_input_tokens: input - 1, output_tokens: 1 },
  } }, at);
  const file = join(dir, "session.jsonl");
  const check = () => coordinatorContext({ projectsDir: join(dir, "missing"), sessionsDir: dir, now }).over;
  try {
    writeFileSync(file, [meta, usage(300_000, 300_000, "2026-12-14T10:00:00Z"), usage(10_000, 310_000, "2026-12-14T11:00:00Z")].join("\n"));
    assert.equal(check().length, 0);
    writeFileSync(file, [meta, usage(300_000, 300_000, "2026-12-14T10:00:00Z")].join("\n"));
    assert.equal(check()[0].context, 300_000);
    writeFileSync(file, [meta, usage(300_000, 300_000, "2026-12-12T10:00:00Z"), event("event_msg", {}, "2026-12-14T11:00:00Z")].join("\n"));
    assert.equal(check().length, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("anonymous t3-* executor threads are not coordinators, whatever their context", () => {
  const t3 = "/Users/u/.t3/worktrees/Telegram-App/t3-9ade14f4-0123456789abcdef";
  const over = overLimitCoordinators([
    { ...row(t3, 500_000), prompt: "Act as the implementation sub-agent for this task." },
    { ...row(t3, 300_000), prompt: "Ты координатор. Прочти docs/agents/COORDINATOR_HANDOFF.md" },
  ], { now });
  assert.deepEqual(over.map((o) => o.context), [300_000]);
});

test("delegated T3 sub-agents are not coordinators", () => {
  const cwd = "/Users/u/.t3/worktrees/Telegram-App/t3-9ade14f4-0123456789abcdef";
  const brief = (kind, task = "") => `[T3 Code: the agent in T3 thread "mcp:1" sent this message] Act as the ${kind} sub-agent for this task.${task}`;
  assert.deepEqual(classifyCwd(cwd, { prompt: brief("review") }), { task: null, role: "unassigned-dev" });
  assert.deepEqual(classifyCwd(cwd, { prompt: brief("review", "\nЗАДАЧА:\n#119") }), { task: 119, role: "review" });
  for (const kind of ["design", "research", "test"])
    assert.equal(classifyCwd(cwd, { prompt: brief(kind) }).role, "unassigned-dev", kind);
});

test("the limit is the growth since the first request, never above the ceiling", () => {
  const over = (start, context) => overLimitCoordinators([{ ...row(coord, context), start }], { now }).map((o) => o.limit);
  assert.deepEqual(over(52_000, 123_000), [], "the end of a normal first turn");
  assert.deepEqual(over(52_000, 160_000), [152_000]);
  assert.deepEqual(over(110_000, 200_000), [], "exactly at the ceiling");
  assert.deepEqual(over(110_000, 205_000), [200_000]);
  for (const start of [undefined, null, 0, NaN]) assert.equal(contextLimit(start), 100_000, String(start));
  assert.match(contextLine(overLimitCoordinators([{ ...row(coord, 160_000), start: 52_000 }], { now })), /160k > 152k/);
});

test("the start is the first request of the session, also after a day, a model switch and a compaction", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "context-start-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const claude = join(dir, "claude");
  const codex = join(dir, "codex");
  for (const d of [claude, codex]) mkdirSync(d);
  const request = (id, model, input, timestamp) => JSON.stringify({ type: "assistant", cwd: coord, timestamp,
    message: { id, model, usage: { input_tokens: input, output_tokens: 1 } } });
  const check = (last) => {
    writeFileSync(join(claude, "s.jsonl"), [
      request("1", "claude-sonnet-4-6", 52_000, "2026-12-11T10:00:00Z"), // outside the 24 hours the scan prices
      request("2", "claude-sonnet-4-6", 150_000, "2026-12-14T09:00:00Z"),
      JSON.stringify({ type: "system", subtype: "compact_boundary", timestamp: "2026-12-14T09:01:00Z" }),
      request("3", "claude-opus-4-6", 80_000, "2026-12-14T09:02:00Z"),
      request("4", "claude-opus-4-6", last, "2026-12-14T11:00:00Z"),
    ].join("\n"));
    return coordinatorContext({ projectsDir: claude, sessionsDir: join(dir, "missing"), now }).over;
  };
  assert.deepEqual(check(151_000), []);
  assert.deepEqual(check(160_000).map((o) => [o.context, o.limit]), [[160_000, 152_000]]);

  const usage = (input, total, timestamp) => JSON.stringify({ type: "event_msg", timestamp, payload: { info: {
    total_token_usage: { input_tokens: total, output_tokens: 1, total_tokens: total + 1 },
    last_token_usage: { input_tokens: input, output_tokens: 1 } } } });
  const codexOver = (last) => {
    writeFileSync(join(codex, "s.jsonl"), [
      JSON.stringify({ type: "session_meta", timestamp: "2026-12-14T09:00:00Z", payload: { cwd: coord } }),
      usage(40_000, 40_000, "2026-12-14T10:00:00Z"), usage(last, 40_000 + last, "2026-12-14T11:00:00Z")].join("\n"));
    return coordinatorContext({ projectsDir: join(dir, "missing"), sessionsDir: codex, now }).over;
  };
  assert.deepEqual(codexOver(139_000), []);
  assert.deepEqual(codexOver(141_000).map((o) => o.limit), [140_000]);
});

test("the start is taken once the tool list has arrived, whichever command asks", (t) => {
  const home = mkdtempSync(join(tmpdir(), "context-tools-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const projects = join(home, ".claude", "projects", "p");
  mkdirSync(projects, { recursive: true });
  const at = Date.now();
  const iso = (i) => new Date(at - 60_000 + i * 1000).toISOString();
  const request = (id, input) => JSON.stringify({ type: "assistant", cwd: coord, timestamp: iso(id), message: { id: String(id), model: "claude-opus-4-6", usage: { input_tokens: input, output_tokens: 1 } } });
  const tools = (type = "deferred_tools_delta") => JSON.stringify({ type: "attachment", cwd: coord, attachment: { type } });
  const limits = (...lines) => {
    writeFileSync(join(projects, "s1.jsonl"), lines.join("\n"));
    const { over } = coordinatorContext({ projectsDir: projects, sessionsDir: join(home, "none"), now: at });
    const blocked = handoffBlock({ tier: "standard", env: { CLAUDE_CODE_SESSION_ID: "s1" }, home });
    assert.equal(blocked !== null, over.length > 0, "delegate.mjs agrees with the dispatcher and progress.mjs context");
    return over.map((o) => o.limit);
  };
  // The evening of 2026-12-25: coordinators were told to hand off at 163k after 8 and 16 minutes.
  assert.deepEqual(limits(tools(), request(1, 52_000), tools(), request(2, 95_000), request(3, 163_000)), []);
  assert.deepEqual(limits(request(1, 52_000), tools(), request(2, 80_000), request(3, 181_000)), [180_000]);
  assert.deepEqual(limits(request(1, 52_000), tools("mcp_instructions_delta"), request(2, 80_000), request(3, 181_000)), [152_000], "connector instructions alone are not the tool list");
  assert.deepEqual(limits(request(1, 52_000), tools("mcp_instructions_delta"), tools(), request(2, 80_000), request(3, 181_000)), [180_000]);
  assert.deepEqual(limits(request(1, 52_000), request(2, 80_000), request(3, 181_000)), [152_000], "files read at once are work, not start");
  assert.deepEqual(limits(request(1, 52_000), request(2, 80_000), tools(), request(3, 120_000), request(4, 181_000)), [152_000], "a later list does not move the start");
  assert.deepEqual(limits(request(1, 52_000), request(1, 52_000), tools(), request(1, 52_000), request(2, 80_000), request(3, 181_000)), [180_000], "one request is written as several lines");
  assert.deepEqual(limits(request(1, 0), tools(), request(2, 80_000), request(3, 181_000)), [180_000], "the second request is the start whatever the first one was");
  assert.deepEqual(limits(request(1, 0), request(2, 80_000), request(3, 181_000)), [100_000], "without a tool list an unknown first request stays unknown");
  assert.deepEqual(limits(request(1, 52_000), tools(), request(2, 0), request(3, 151_000)), [100_000], "an unknown second request leaves the start unknown");
  assert.deepEqual(limits(request(1, 80_000), tools(), request(2, 60_000), request(3, 170_000)), [160_000], "the second request is the start even when it is smaller");
});

test("a first request of unknown size is not replaced by a later one: the plain limit stays", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "context-unknown-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [claude, codex, none] = ["claude", "codex", "none"].map((name) => join(dir, name));
  for (const d of [claude, codex]) mkdirSync(d);
  const limits = (over) => over.map((o) => [o.context, o.limit]);

  const message = (id, usage, timestamp, model = "claude-opus-4-6") => JSON.stringify({ type: "assistant", cwd: coord, timestamp, message: { id, model, usage } });
  const claudeOver = (...first) => {
    writeFileSync(join(claude, "s.jsonl"), [...first, message("2", { input_tokens: 120_000, output_tokens: 1 }, "2026-12-14T10:00:00Z"),
      message("3", { input_tokens: 150_000, output_tokens: 1 }, "2026-12-14T11:00:00Z")].join("\n"));
    return limits(coordinatorContext({ projectsDir: claude, sessionsDir: none, now }).over);
  };
  for (const usage of [undefined, { input_tokens: 0, output_tokens: 1 }])
    assert.deepEqual(claudeOver(message("1", usage, "2026-12-14T09:00:00Z")), [[150_000, 100_000]], JSON.stringify(usage));
  // An API error is written as a synthetic message: it is not a request.
  assert.deepEqual(claudeOver(message("1", { input_tokens: 0, output_tokens: 0 }, "2026-12-14T09:00:00Z", "<synthetic>")), []);

  const event = (last, total, timestamp) => JSON.stringify({ type: "event_msg", timestamp, payload: { info: {
    total_token_usage: { input_tokens: total, output_tokens: 1, total_tokens: total + 1 },
    ...(last === undefined ? {} : { last_token_usage: { input_tokens: last, output_tokens: 1 } }) } } });
  const codexOver = (...events) => {
    writeFileSync(join(codex, "s.jsonl"), [JSON.stringify({ type: "session_meta", timestamp: "2026-12-14T09:00:00Z", payload: { cwd: coord } }),
      ...events, event(150_000, 400_000, "2026-12-14T11:00:00Z")].join("\n"));
    return limits(coordinatorContext({ projectsDir: none, sessionsDir: codex, now }).over);
  };
  const second = event(120_000, 250_000, "2026-12-14T10:00:00Z");
  for (const last of [undefined, 0]) assert.deepEqual(codexOver(event(last, 50_000, "2026-12-14T09:30:00Z"), second), [[150_000, 100_000]], String(last));
  assert.deepEqual(codexOver(second), [[150_000, 100_000]], "the running total shows that earlier requests are missing");
});

// A home directory with one Claude and one Codex session: the first request, then the latest.
function fakeHome(t, { context, start = 1, cwd = coord, prompt = "" }) {
  const home = mkdtempSync(join(tmpdir(), "handoff-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const [before, at] = [60_000, 0].map((ms) => new Date(Date.now() - ms).toISOString());
  const claude = join(home, ".claude", "projects", "p");
  const codex = join(home, ".codex", "sessions", "2026", "12", "14");
  mkdirSync(claude, { recursive: true });
  mkdirSync(codex, { recursive: true });
  writeFileSync(join(claude, "s1.jsonl"), [
    JSON.stringify({ type: "user", cwd, message: { content: prompt } }),
    ...[[start, before], [context, at]].map(([input_tokens, timestamp], i) => JSON.stringify({ type: "assistant", cwd, timestamp,
      message: { id: String(i), model: "claude-sonnet-4-6", usage: { input_tokens, output_tokens: 1 } } })),
  ].join("\n"));
  writeFileSync(join(codex, "rollout-2026-12-14T11-00-00-x1.jsonl"), [
    JSON.stringify({ type: "session_meta", timestamp: at, payload: { cwd } }),
    ...[[start, start, before], [context, start + context, at]].map(([input, total, timestamp]) => JSON.stringify({ type: "event_msg", timestamp,
      payload: { info: { total_token_usage: { input_tokens: total, output_tokens: 1, total_tokens: total + 1 },
        last_token_usage: { input_tokens: input, output_tokens: 1 } } } })),
  ].join("\n"));
  return home;
}

test("an oversized coordinator cannot start new executors, from Claude or Codex", (t) => {
  const home = fakeHome(t, { context: 300_000 });
  for (const env of [{ CLAUDE_CODE_SESSION_ID: "s1" }, { CODEX_THREAD_ID: "x1" }])
    for (const tier of ["standard", "complex"])
      assert.match(handoffBlock({ tier, env, home }), /300k > 100k.*COORDINATOR_HANDOFF\.md/s);
});

test("a coordinator that has only read its handoff can start executors", (t) => {
  const env = { CLAUDE_CODE_SESSION_ID: "s1" };
  assert.equal(handoffBlock({ tier: "standard", env, home: fakeHome(t, { start: 52_000, context: 123_000 }) }), null);
  assert.match(handoffBlock({ tier: "standard", env, home: fakeHome(t, { start: 52_000, context: 160_000 }) }), /160k > 152k/);
  assert.match(handoffBlock({ tier: "standard", env, home: fakeHome(t, { start: 110_000, context: 205_000 }) }), /205k > 200k/);
});

test("review, quick and critical launches, small coordinators, executors and unknown callers pass", (t) => {
  const env = { CLAUDE_CODE_SESSION_ID: "s1" };
  const big = fakeHome(t, { context: 300_000 });
  for (const tier of ["review", "quick", "critical"]) assert.equal(handoffBlock({ tier, env, home: big }), null, tier);
  assert.equal(handoffBlock({ tier: "standard", env: {}, home: big }), null);
  assert.equal(handoffBlock({ tier: "standard", env: { CLAUDE_CODE_SESSION_ID: "missing" }, home: big }), null);
  assert.equal(handoffBlock({ tier: "standard", env, home: fakeHome(t, { context: COORDINATOR_CONTEXT_LIMIT }) }), null);
  assert.equal(handoffBlock({ tier: "standard", env, home: fakeHome(t, { context: 300_000, cwd: worker }) }), null);
});

test("a launcher that passes on its own env drops the caller ids", (t) => {
  const env = { CLAUDE_CODE_SESSION_ID: "s1", CODEX_THREAD_ID: "x1", PATH: "/bin" };
  const passed = withoutCaller(env);
  assert.deepEqual(passed, { PATH: "/bin" });
  assert.equal(handoffBlock({ tier: "standard", env: passed, home: fakeHome(t, { context: 300_000 }) }), null);
});

test("a delegated sub-agent in the shared checkout is not held", (t) => {
  const prompt = "Act as the research sub-agent for this task.";
  const home = fakeHome(t, { context: 300_000, prompt });
  assert.equal(handoffBlock({ tier: "standard", env: { CLAUDE_CODE_SESSION_ID: "s1" }, home }), null);
});

test("delegate run refuses an oversized coordinator before touching T3", (t) => {
  const home = fakeHome(t, { context: 300_000 });
  const script = fileURLToPath(new URL("./delegate.mjs", import.meta.url));
  const r = spawnSync(process.execPath, [script, "run", "--branch", "r1-x", "--title", "R1", "do it"], {
    encoding: "utf8",
    // Node stands in for the t3 CLI, which CI does not have.
    env: { HOME: home, T3CODE_CLI_PATH: process.execPath, T3CODE_HOME: join(home, "no-t3"), CLAUDE_CODE_SESSION_ID: "s1" },
  });
  assert.equal(r.status, 77, r.stderr);
  assert.match(r.stderr, /COORDINATOR_HANDOFF/);
});
