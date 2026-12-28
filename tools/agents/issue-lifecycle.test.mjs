import assert from "node:assert/strict";
import { test } from "node:test";
import { boardMove, isLed, liveThreads, manualAbandoned, mergeFinished } from "./issue-lifecycle.mjs";

const now = Date.parse("2026-12-27T20:00:00Z");
const ago = (h) => new Date(now - h * 3600_000).toISOString();
const issue = (extra = {}, labels = ["queue", "status:in-progress"]) => ({ number: 185, state: "open", body: "<!-- task: 10200 -->", updated_at: ago(10), labels: labels.map((name) => ({ name })), ...extra });
const facts = (extra = {}) => ({ issue: issue(), open: [], merged: [{ number: 7, at: ago(3) }], comments: [], led: false, now, ...extra });

test("a task with only merged PRs and no live thread is finished", () => {
  assert.equal(mergeFinished(facts()), true);
});

test("open PRs, a leading thread, a fresh merge or unticked items keep it in progress", () => {
  assert.equal(mergeFinished(facts({ open: [{ number: 8 }] })), false);
  assert.equal(mergeFinished(facts({ led: true })), false);
  assert.equal(mergeFinished(facts({ merged: [] })), false);
  assert.equal(mergeFinished(facts({ merged: [{ number: 7, at: ago(1) }] })), false);
  assert.equal(mergeFinished(facts({ issue: issue({ body: "- [x] a\n- [ ] b" }) })), false);
});

test("a later comment with unfinished work or a return after checking keeps it in progress", () => {
  const comment = (body, h = 1) => [{ body, created_at: ago(h) }];
  assert.equal(mergeFinished(facts({ comments: comment("Осталась приёмка окна") })), false);
  assert.equal(mergeFinished(facts({ comments: comment("Правка владельца: ещё кнопка") })), false);
  assert.equal(mergeFinished(facts({ comments: comment("Осталась приёмка", 5) })), true, "older than the merge");
  assert.equal(mergeFinished(facts({ comments: comment("На проде. Осталась проверка.\n<!-- on-prod:7 -->") })), false);
  assert.equal(mergeFinished(facts({ comments: comment("<!-- on-prod:6 -->") })), true, "new code since that check");
});

test("a thread leads a task by its title, the Issue number or a linked PR", () => {
  const t = (title, prs = []) => [{ title, pullRequests: prs.map((number) => ({ number })) }];
  assert.equal(isLed(issue(), t("R10200 · x")), true);
  assert.equal(isLed(issue(), t("Заливы: 185, 184 до прода")), true);
  assert.equal(isLed(issue(), t("Правки", [7]), [7]), true);
  assert.equal(isLed(issue(), t("R1850 · другое")), false);
  assert.equal(isLed(issue({ number: 27, body: "<!-- task: 12 -->" }), t("Правки 27.12")), false);
  assert.equal(liveThreads([{ status: "running" }, { status: "completed" }, { status: "waiting", settledAt: ago(1) }]).length, 1);
});

test("manual is dropped only from a task nobody leads and nobody touched for a while", () => {
  const manual = issue({}, ["queue", "manual", "status:new"]);
  assert.equal(manualAbandoned({ issue: manual, led: false, now }), true);
  assert.equal(manualAbandoned({ issue: manual, led: true, now }), false);
  assert.equal(manualAbandoned({ issue: { ...manual, updated_at: ago(1) }, led: false, now }), false);
  assert.equal(manualAbandoned({ issue: issue(), led: false, now }), false);
});

test("the board column follows the status and never reopens a closed Issue", () => {
  assert.equal(boardMove(issue(), "Backlog"), "In progress");
  assert.equal(boardMove(issue(), "In progress"), null);
  assert.equal(boardMove(issue({}, ["queue", "status:on-prod"]), "Todo"), "In review");
  assert.equal(boardMove(issue({ state: "closed" }), "In progress"), "Done");
  assert.equal(boardMove(issue({ state: "closed", state_reason: "not_planned" }), null), "Not planned");
  assert.equal(boardMove(issue({ state: "closed" }), "Duplicate"), null);
  assert.equal(boardMove(issue({}, ["queue"]), "Backlog"), null);
});

test("sync drops an abandoned manual, moves finished work once and moves the card", async () => {
  const { syncBoard, unstick } = await import("./issues.mjs");
  const writes = [];
  const gh = {
    repo: "o/tasks",
    call: async (path, { method = "GET", body } = {}) => { writes.push([method, path, body]); return {}; },
    all: async () => [],
    graphql: async (query, variables) => query.startsWith("mutation") ? writes.push(["board", variables.input.statusId])
      : { repository: { planningStatuses: { nodes: [{ id: "IS_progress", name: "In progress" }, { id: "IS_review", name: "In review" }] }, issues: { pageInfo: { hasNextPage: false }, nodes: [{ id: "I1", number: 185, status: { name: "In progress" } }] } } },
  };
  const issues = [issue({ author_association: "OWNER", labels: ["queue", "manual", "status:in-progress"].map((name) => ({ name })) })];
  const pulls = [{ number: 7, state: "closed", merged_at: ago(3), title: "R10200 · x", head: { ref: "x" } }];
  await unstick(gh, issues, pulls, null, now);
  assert.equal(writes.length, 0, "unknown threads move nothing");
  await unstick(gh, issues, pulls, [], now);
  assert.deepEqual(writes.map((w) => w[0]), ["DELETE", "PUT", "POST"]);
  assert.deepEqual(writes[1][2].labels, ["queue", "status:merged"]);
  await syncBoard(gh, issues);
  assert.deepEqual(writes.at(-1), ["board", "IS_review"]);
});
