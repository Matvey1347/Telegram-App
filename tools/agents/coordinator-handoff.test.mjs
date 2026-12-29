import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { activeSessions, requestHandoffs, REPEAT_MS } from "./coordinator-handoff.mjs";
import { launchAll } from "./dispatch.mjs";

const now = Date.parse("2026-12-25T12:00:00Z");
const thread = (id, extra) => ({ threadId: id, title: "Координатор", status: "running", settledAt: null, ...extra });
const over = (session, context, limit = 152_000) => ({ session, context, limit });

// A pass with a fake T3: `owners` maps session id -> the thread using it now.
function pass({ threads = [thread("a")], sessions = [over("s-a", 305_000)], owners = { "s-a": "a" }, state = {}, at = now, ...opts }) {
  const sent = [];
  const saved = [];
  const warned = [];
  let scans = 0;
  const asked = requestHandoffs({
    threads, state, now: at,
    overLimit: () => { scans++; return sessions; },
    sessions: () => new Map(Object.entries(owners)),
    send: (id, text) => sent.push({ id, text }),
    save: (s) => saved.push({ ...s }),
    warn: (line) => warned.push(line),
    ...opts,
  });
  return { sent, saved, warned, asked, state, scans };
}

test("a live coordinator over the limit is told to hand off, with its size and the way to do it", () => {
  const { sent, asked, saved } = pass({});
  assert.deepEqual(sent.map((s) => s.id), ["a"]);
  assert.match(sent[0].text, /305k > 152k/);
  assert.match(sent[0].text, /handoff/);
  assert.match(sent[0].text, /t3_thread_launch/);
  assert.equal(asked.length, 1);
  assert.deepEqual(saved, [{ "handoff:a": now }]);
});

test("the request names every step that moves the owner to the new thread: pin, owner bot address, unpin, settle (Issue 224)", () => {
  const { text } = pass({}).sent[0];
  const steps = ["t3_thread_launch", 'action "pin"', "~/.config/nexeloq-agents/coordinator-thread", 'action "unpin"', 'action "settle"'].map((s) => text.indexOf(s));
  assert.ok(steps.every((at) => at >= 0), text);
  assert.deepEqual(steps, steps.toSorted((a, b) => a - b), "the old thread leaves only after the new one is pinned and reachable");
});

test("an idle thread is never woken: its context costs nothing until someone writes to it", () => {
  for (const extra of [{ status: "completed" }, { status: "limited" }, { settledAt: "2026-12-25T10:00:00Z" }]) {
    const r = pass({ threads: [thread("a", extra)] });
    assert.equal(r.sent.length, 0, JSON.stringify(extra));
    assert.equal(r.scans, 0, "no transcript scan without a live candidate");
  }
});

test("a new thread is not told about the old session of a finished one or of an executor", () => {
  const finished = thread("old", { status: "completed" });
  const executor = thread("old", { title: "R9874 · x" });
  for (const old of [finished, executor])
    assert.equal(pass({ threads: [thread("a"), old], sessions: [over("s-old", 300_000)], owners: { "s-old": "old", "s-a": "a" } }).sent.length, 0);
  assert.equal(pass({ owners: {} }).sent.length, 0, "a session no thread uses now belongs to nobody");
});

const noSqlite = spawnSync("sqlite3", ["-version"]).status !== 0 && "no sqlite3 command";
test("the owner of a session comes from T3's active provider session, not an earlier one", { skip: noSqlite }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "t3-db-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "statev2.sqlite");
  execFileSync("sqlite3", [file, `CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, active_provider_thread_id TEXT);
    CREATE TABLE orchestration_v2_projection_provider_threads (provider_thread_id TEXT, thread_id TEXT, payload_json TEXT);
    INSERT INTO orchestration_v2_projection_threads VALUES ('a', 'p2'), ('b', NULL);
    INSERT INTO orchestration_v2_projection_provider_threads VALUES
      ('p1', 'a', '{"nativeThreadRef":{"nativeId":"s-before"}}'), ('p2', 'a', '{"nativeThreadRef":{"nativeId":"s-now"}}'),
      ('p3', 'b', '{"nativeThreadRef":{"nativeId":"s-b"}}');`]);
  assert.deepEqual([...activeSessions(file)], [["s-now", "a"]]);
});

test("the request is repeated only after the pause", () => {
  const { state } = pass({});
  assert.equal(pass({ state, at: now + REPEAT_MS - 1 }).sent.length, 0);
  assert.equal(pass({ state, at: now + REPEAT_MS }).sent.length, 1);
});

test("a dry run neither sends nor remembers; one failing thread does not stop the others", () => {
  const args = { threads: [thread("a"), thread("b")], sessions: [over("s-a", 305_000), over("s-b", 200_000)], owners: { "s-a": "a", "s-b": "b" } };
  const dry = pass({ ...args, dryRun: true });
  assert.equal(dry.asked.length, 2);
  assert.equal(dry.sent.length + dry.saved.length, 0);
  assert.deepEqual(dry.state, {});
  const sent = [];
  const r = pass({ ...args, send: (id) => { if (id === "a") throw new Error("offline"); sent.push(id); } });
  assert.deepEqual(sent, ["b"]);
  assert.deepEqual(Object.keys(r.state), ["handoff:b"]);
});

test("a failed save sends nothing, so it cannot repeat every tick, and tasks are still launched", () => {
  const fail = () => { throw new Error("disk full"); };
  const r = pass({ save: fail });
  assert.equal(r.sent.length, 0);
  assert.deepEqual(r.state, {});
  assert.match(r.warned[0], /disk full/);
  for (const broken of [{ sessions: fail }, { overLimit: fail }]) assert.deepEqual(pass(broken).asked, []);
  const launched = launchAll({ launch: [{ lane: "build", task: { id: 1 }, attempts: 0 }], state: r.state, start: () => ({ started: true }), save: () => {} });
  assert.deepEqual(launched.started, ["build:1"]);
});
