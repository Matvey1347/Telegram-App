import assert from "node:assert/strict";
import { test } from "node:test";
import { requestHandoffs, REPEAT_MS } from "./coordinator-handoff.mjs";

const now = Date.parse("2026-12-25T12:00:00Z");
const wt = (name) => `/Users/u/.t3/worktrees/Telegram-App/${name}-0123456789abcdef`;
const thread = (id, extra) => ({ threadId: id, title: "Координатор", status: "running", settledAt: null, ...extra });
const over = (cwd, context) => ({ cwd, context, at: "2026-12-25T11:59:00Z" });

// A pass with a fake T3: `worktrees` maps thread id -> its worktree.
function pass({ threads, sessions, worktrees, state = {}, at = now, ...opts }) {
  const sent = [];
  let scans = 0;
  const asked = requestHandoffs({
    threads, state, now: at,
    overLimit: () => { scans++; return sessions; },
    worktreeOf: (id) => worktrees[id],
    send: (id, text) => sent.push({ id, text }),
    ...opts,
  });
  return { sent, asked, state, scans };
}

test("a live coordinator over the limit is told to hand off, with its size and the way to do it", () => {
  const cwd = wt("t3-aaaaaaaa");
  const { sent, asked } = pass({ threads: [thread("a")], sessions: [over(cwd, 305_000)], worktrees: { a: cwd } });
  assert.deepEqual(sent.map((s) => s.id), ["a"]);
  assert.match(sent[0].text, /305k > 100k/);
  assert.match(sent[0].text, /handoff/);
  assert.match(sent[0].text, /t3_thread_launch/);
  assert.equal(asked.length, 1);
});

test("an idle thread is never woken: its context costs nothing until someone writes to it", () => {
  const cwd = wt("t3-aaaaaaaa");
  for (const extra of [{ status: "completed" }, { status: "limited" }, { settledAt: "2026-12-25T10:00:00Z" }]) {
    const r = pass({ threads: [thread("a", extra)], sessions: [over(cwd, 305_000)], worktrees: { a: cwd } });
    assert.equal(r.sent.length, 0, JSON.stringify(extra));
    assert.equal(r.scans, 0, "no transcript scan without a live candidate");
  }
});

test("executors and threads within the limit are left alone", () => {
  const cwd = wt("t3-aaaaaaaa");
  assert.equal(pass({ threads: [thread("a", { title: "R9874 · x" })], sessions: [over(cwd, 305_000)], worktrees: { a: cwd } }).sent.length, 0);
  assert.equal(pass({ threads: [thread("a")], sessions: [over(wt("t3-bbbbbbbb"), 305_000)], worktrees: { a: cwd } }).sent.length, 0);
});

test("two live threads in one worktree are ambiguous, so neither is told", () => {
  const cwd = wt("t3-aaaaaaaa");
  assert.equal(pass({ threads: [thread("a"), thread("b")], sessions: [over(cwd, 305_000)], worktrees: { a: cwd, b: cwd } }).sent.length, 0);
});

test("the request is repeated only after the pause", () => {
  const cwd = wt("t3-aaaaaaaa");
  const args = { threads: [thread("a")], sessions: [over(cwd, 305_000)], worktrees: { a: cwd } };
  const { state } = pass(args);
  assert.equal(pass({ ...args, state, at: now + REPEAT_MS - 1 }).sent.length, 0);
  assert.equal(pass({ ...args, state, at: now + REPEAT_MS }).sent.length, 1);
});

test("a dry run reports without sending or remembering; one failing thread does not stop the others", () => {
  const [a, b] = [wt("t3-aaaaaaaa"), wt("t3-bbbbbbbb")];
  const args = { threads: [thread("a"), thread("b")], sessions: [over(a, 305_000), over(b, 200_000)], worktrees: { a, b } };
  const dry = pass({ ...args, dryRun: true });
  assert.equal(dry.asked.length, 2);
  assert.equal(dry.sent.length, 0);
  assert.deepEqual(dry.state, {});
  const sent = [];
  const r = pass({ ...args, send: (id) => { if (id === "a") throw new Error("offline"); sent.push(id); } });
  assert.deepEqual(sent, ["b"]);
  assert.deepEqual(Object.keys(r.state), ["handoff:b"]);
});
