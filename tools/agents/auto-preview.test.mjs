import { test } from "node:test";
import assert from "node:assert/strict";
import { autoPreview, conflictsOf, writeComment } from "./auto-preview.mjs";
import { reportBody } from "./issue-queue.mjs";

const issue = (number, body = "", extra = {}) => ({ number, state: "open", author_association: "OWNER", labels: [{ name: "queue" }], body, title: `Правка ${number}`, ...extra });
const pull = (number, ref = `x-${number}`, sha = `sha-${number}`) => ({ number, state: "open", merged_at: null, title: "", head: { ref, sha, repo: { full_name: "o/code" } }, base: { repo: { full_name: "o/code" } } });

// A stand that behaves like the preview command: a merged PR joins `refs`.
function stand({ issues, pulls, refs = [], conflicts = {}, migrations = [] }) {
  const log = { added: [], comments: [], filesRead: [] };
  const world = { issues, pulls, refs, conflicts, state: {}, previewHead: "head-1", log };
  world.pass = (now = 1) => autoPreview({ ...world, now,
    files: async (n) => { log.filesRead.push(n); return migrations.includes(n) ? ["apps/api/prisma/migrations/1_a/migration.sql"] : ["apps/web/a.tsx"]; },
    add: async (n) => { log.added.push(n); if (conflicts[n]) return conflicts[n]; refs.push({ kind: "pr", number: n }); return null; },
    comment: async (...args) => { log.comments.push(args); } });
  return world;
}

test("adds the open PRs of open Issues one per pass and never twice", async () => {
  const w = stand({
    issues: [issue(1, "<!-- pr: 12, 13, 99 -->"), issue(2), issue(3, "<!-- pr: 14 -->", { state: "closed" }), issue(4, "<!-- pr: 15 -->", { author_association: "NONE" })],
    pulls: [pull(12), pull(13), pull(14), pull(15), pull(16, "r20002-build-a"), pull(17)],
  });
  assert.equal(await w.pass(), 12);
  assert.equal(await w.pass(), 13);
  // PR 16 belongs to Issue 2 by the number in its branch.
  assert.equal(await w.pass(), 16);
  assert.equal(await w.pass(), null);
  assert.deepEqual(w.log.added, [12, 13, 16]);
  assert.deepEqual(w.log.comments, []);
});

test("a PR from a fork never reaches the stand, whatever it is called", async () => {
  const fork = (number, ref, title, repo) => ({ ...pull(number, ref), title, author_association: "NONE", head: { ref, sha: "s", repo } });
  const other = { full_name: "stranger/code" };
  const w = stand({ issues: [issue(2, "<!-- pr: 14 -->")], pulls: [fork(12, "r20002-x", "", other), fork(13, "x", "R20002 fix", other), fork(14, "y", "", other), fork(15, "r20002-y", "", null)] });
  assert.equal(await w.pass(), null);
  assert.deepEqual([w.log.added, w.log.filesRead, w.log.comments], [[], [], []]);
});

test("a PR whose files cannot be read does not stop the others or empty the report", async () => {
  const w = stand({ issues: [issue(1, "<!-- pr: 12, 13, 14 -->")], pulls: [pull(12), pull(13), pull(14)] });
  const warnings = [];
  const read = async (n) => { if (n === 12) throw new Error("GitHub 502"); return n === 13 ? ["prisma/migrations/1/migration.sql"] : []; };
  assert.equal(await autoPreview({ ...w, files: read, add: async () => null, comment: async () => {}, warn: (m) => warnings.push(m) }), 14);
  assert.deepEqual(w.state.migrations, [{ issue: 1, pr: 13 }]);
  assert.deepEqual(warnings, ["preview: PR 12: GitHub 502"]);
});

test("a PR an executor has added by branch name is not added again", async () => {
  const w = stand({ issues: [issue(1, "<!-- pr: 12 -->")], pulls: [pull(12, "feature")], refs: [{ kind: "branch", name: "feature" }] });
  assert.equal(await w.pass(), null);
  assert.deepEqual(w.log.added, []);
});

test("a conflict is told once, does not hold back other PRs and is tried again on a new head", async () => {
  const w = stand({ issues: [issue(1, "<!-- pr: 12, 13, 14 -->")], pulls: [pull(12), pull(13), pull(14)], conflicts: { 12: ["a.ts"] } });
  assert.equal(await w.pass(1), 13);
  assert.equal(await w.pass(2), 14);
  await w.pass(3);
  assert.deepEqual(w.log.added, [12, 13, 14]);
  w.previewHead = "head-2";
  await w.pass(4);
  assert.deepEqual(w.log.added, [12, 13, 14, 12]);
  assert.deepEqual(w.log.comments, [[1, 12, ["a.ts"]]]);
  w.pulls[0] = pull(12, "x-12", "fixed");
  delete w.conflicts[12];
  assert.equal(await w.pass(5), 12);
  assert.deepEqual(w.log.comments.at(-1), [1, 12, []]);
});

test("PRs never tried go before one that conflicts with every new preview", async () => {
  const w = stand({ issues: [issue(1, "<!-- pr: 12 -->")], pulls: [pull(12)], conflicts: { 12: ["a.ts"] } });
  await w.pass(1);
  w.previewHead = "head-2";
  w.issues[0].body = "<!-- pr: 12, 13 -->";
  w.pulls.push(pull(13));
  assert.equal(await w.pass(2), 13);
  assert.deepEqual(w.log.added, [12, 13]);
});

test("a tracked PR in conflict is told but left to the preview's own refresh", async () => {
  const refs = [{ kind: "pr", number: 12, conflict: { files: ["a.ts"] } }, { kind: "pr", number: 13, conflict: { files: [], unavailable: true } }];
  const w = stand({ issues: [issue(1, "<!-- pr: 12, 13 -->")], pulls: [pull(12), pull(13)], refs });
  await w.pass();
  await w.pass();
  assert.deepEqual(w.log.added, []);
  assert.deepEqual(w.log.comments, [[1, 12, ["a.ts"]]]);
});

test("a PR with a migration only goes to the report; its files are read once per head", async () => {
  const w = stand({ issues: [issue(1, "<!-- pr: 12 -->")], pulls: [pull(12)], migrations: [12] });
  await w.pass();
  await w.pass();
  assert.deepEqual(w.log.added, []);
  assert.deepEqual(w.log.filesRead, [12]);
  assert.deepEqual(w.state.migrations, [{ issue: 1, pr: 12 }]);
  assert.match(reportBody({ issues: [], migrations: w.state.migrations, repo: "o/r" }), /## Миграции: не добавлены на localhost автоматически\n\n- #1, PR 12/);
});

test("a failed command keeps what is known and lets the other PRs go first next time", async () => {
  const w = stand({ issues: [issue(1, "<!-- pr: 12, 13 -->")], pulls: [pull(12), pull(13)] });
  await assert.rejects(autoPreview({ ...w, now: 1, files: async () => [], comment: async () => {}, add: async () => { throw new Error("origin недоступен"); } }));
  assert.equal(await w.pass(2), 13);
});

test("the Issue keeps one comment per PR", async () => {
  const comments = [];
  const writes = [];
  const gh = { all: async () => comments, call: async (path, { method, body }) => {
    writes.push(`${method} ${path}`);
    if (method === "POST") comments.push({ id: 5, body: body.body }); else comments[0].body = body.body;
  } };
  await writeComment(gh, 1, 12, []);
  await writeComment(gh, 1, 12, ["a.ts"]);
  await writeComment(gh, 1, 12, ["a.ts"]);
  assert.match(comments[0].body, /`a\.ts`/);
  await writeComment(gh, 1, 12, []);
  assert.match(comments[0].body, /конфликт ушёл/);
  assert.deepEqual(writes, ["POST /issues/1/comments", "PATCH /issues/comments/5"]);
});

test("only a refused merge counts as a conflict", () => {
  assert.deepEqual(conflictsOf('[preview] PR #1 не влилась\n[preview-conflicts] ["a, b.ts"]\n'), ["a, b.ts"]);
  assert.equal(conflictsOf("[preview-conflicts] []").length, 1);
  assert.equal(conflictsOf("[preview] git fetch не удался"), null);
});

test("an open PR shared by several Issues is added once", async () => {
  const w = stand({ issues: [issue(1, "<!-- pr: 12 -->"), issue(2, "<!-- pr: 12 -->")], pulls: [pull(12)], conflicts: { 12: ["a.ts"] } });
  assert.equal(await w.pass(), null);
  assert.deepEqual(w.log.added, [12]);
});
