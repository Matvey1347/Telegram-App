import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { costLabel, costLine, costOf, deployTargets, issueToTask, labelSet, mergeQueue, nextStatus, prsOf, reportBody, toArchive, withLabel, withNamedTask } from "./issue-queue.mjs";
import { brief, plan } from "./dispatch.mjs";
import { advance, linkPr, markStarted, writeCost } from "./issues.mjs";
import { classifyCwd, withIssueIds } from "./usage-collect.mjs";

const issue = (number, status, extra = {}) => ({ number, title: `edit ${number}`, author_association: "OWNER", body: "", state: "open", labels: ["queue", `status:${status}`, "area:crm"], ...extra });

test("queue label catalog contains the four explicit Progress sections", () => {
  assert.deepEqual(labelSet().filter((label) => label.name.startsWith("section:")).map((label) => label.name).sort(), ["section:automation", "section:design", "section:feature", "section:fix"]);
});

test("an Issue made from a task file keeps the task id, a new one never repeats an old id", () => {
  assert.equal(issueToTask(issue(2700, "new", { body: "<!-- task: 10060 -->\ntext" })).id, 10060);
  const own = issueToTask(issue(7, "new", { html_url: "https://github.com/o/tasks/issues/7", body: "<!-- depends: 10060, 2700 -->" }));
  assert.deepEqual([own.id, own.issueRef, own.status, own.depends], [20007, "o/tasks#7", "queued", [10060, 2700]]);
});

test("open task files without an Issue are reported, not launched and not lost", () => {
  const files = [{ id: 1, status: "done" }, { id: 2, status: "queued" }, { id: 10060, status: "queued" }];
  const { tasks, missing } = mergeQueue([issue(2700, "in-progress", { body: "<!-- task: 10060 -->" })], files);
  assert.deepEqual(tasks.map((t) => [t.id, t.status]), [[10060, "in_progress"], [1, "done"]]);
  assert.deepEqual(missing.map((t) => t.id), [2]);
});

test("two Issues for one task are an error", () => {
  const body = "<!-- task: 5 -->";
  assert.throws(() => mergeQueue([issue(1, "new", { body }), issue(2, "new", { body })], []), /task 5/);
});

test("an Issue without a status or outside the queue never starts", () => {
  assert.equal(issueToTask(issue(3, "", { labels: ["queue"] })).status, "blocked");
  assert.equal(issueToTask(issue(6, "backlog")).status, "blocked");
  assert.equal(issueToTask(issue(7, "in-progress", { labels: ["queue", "manual", "status:in-progress"] })).status, "blocked");
  assert.equal(mergeQueue([{ number: 4, title: "x", state: "open", author_association: "OWNER", labels: ["bug"] }, issue(5, "new", { author_association: "NONE" })], []).tasks.length, 0);
});

test("status moves only when every merged PR runs in every app it changes", () => {
  const live = { api: ["a"], web: ["a", "b"], localhost: ["a", "b"] };
  const contains = (place, sha) => (live[place] ? live[place].includes(sha) : null);
  const step = (status, merged, open = []) => nextStatus({ status, merged, open, contains });
  assert.equal(step("merged", [{ sha: "a", targets: ["api", "web"] }]), "on-prod");
  assert.equal(step("merged", [{ sha: "b", targets: ["api"] }]), "on-localhost");
  assert.equal(step("on-localhost", [{ sha: "b", targets: ["api"] }]), null);
  assert.equal(step("merged", [{ sha: "a", targets: ["groshly"] }]), "on-localhost", "unknown version is not production");
  assert.equal(step("merged", [{ sha: "a", targets: ["api"] }], [{ number: 1 }]), null, "an open PR means unfinished work");
  assert.equal(step("in-progress", [{ sha: "a", targets: [] }]), null);
  assert.equal(step("merged", []), null);
});

test("deploy targets follow the changed files", () => {
  assert.deepEqual(deployTargets(["apps/web/a.ts"]), ["web"]);
  assert.deepEqual(deployTargets(["packages/shared/a.ts"]), ["api", "web"]);
  assert.deepEqual(deployTargets(["products/finance/a.ts"]), ["groshly"]);
  assert.deepEqual(deployTargets(["docs/a.md", "tools/x.mjs", "AGENTS.md"]), []);
  assert.deepEqual(deployTargets(["pnpm-lock.yaml"]), ["api", "web", "groshly"], "an unknown file may change every app");
  assert.equal(deployTargets(["apps/standalone/other/Dockerfile"]).length, 3);
  assert.equal(deployTargets(["products/new/a.ts", "apps/web/a.ts"]).length, 3);
});

test("only old closed queue Issues are archived, once", () => {
  const now = Date.parse("2026-12-26T00:00:00Z");
  const closed = (n, at, labels = ["queue"]) => ({ number: n, author_association: "OWNER", state: "closed", closed_at: at, labels });
  const rows = [closed(1, "2026-12-10T00:00:00Z"), closed(2, "2026-12-24T00:00:00Z"), closed(3, "2026-12-10T00:00:00Z", ["queue", "archived"]), closed(4, "2026-12-10T00:00:00Z", ["bug"])];
  assert.deepEqual(toArchive(rows, now).map((i) => i.number), [1]);
});

test("cost splits work and review and marks coordination as an estimate", () => {
  const c = costOf({ usd: 10, usdReview: 2 }, { coordUsd: 20, devUsd: 100 }, 2);
  assert.equal(costLine(c), "стоимость $12.00, работа $8.00, ревью $2.00, координация $2.00 (оценка), раундов ревью 2");
  assert.equal(costLabel(c), "5-20");
  assert.equal(costOf(undefined, {}), null);
});

test("a new status replaces the old one and keeps the other labels", () => {
  assert.deepEqual(withLabel(issue(1, "new"), "status", "in-progress"), ["queue", "area:crm", "status:in-progress"]);
});

test("the report hides archived work and shows tasks without an Issue", () => {
  const old = { ...issue(8, "on-prod"), state: "closed", labels: ["queue", "archived"] };
  const text = reportBody({ issues: [issue(7, "needs-owner"), old], missing: [{ id: 2, title: "file" }], repo: "o/r", now: 0 });
  assert.match(text, /## Ждут вас\n\n- #7 edit 7/);
  assert.doesNotMatch(text, /#8 /);
  assert.match(text, /Задачи без Issue: 1/);
});

test("spend of a new Issue is not given to a task whose id is its prefix", () => {
  const dir = mkdtempSync(join(tmpdir(), "issues-"));
  writeFileSync(join(dir, "issue-queue.json"), "[2700, 270]");
  const ids = new Set(withIssueIds([{ id: 270 }], dir).map((t) => t.id));
  assert.equal(classifyCwd("/x/.t3/worktrees/Telegram-App/r2700-build-abc", { taskIds: ids }).task, 2700);
  assert.deepEqual(withIssueIds([{ id: 1 }], join(dir, "none")), [{ id: 1 }]);
});

// GitHub in memory; `fail` rejects the first write whose path matches.
function fakeGithub(rows, fail, onWrite) {
  const comments = [];
  const gh = {
    comments,
    call: async (path, { method = "GET", body } = {}) => {
      const row = rows.find((i) => path.startsWith(`/issues/${i.number}`));
      if (!row) throw new Error("GitHub 404");
      if (method === "GET") return row;
      if (fail?.test(path)) { fail = null; throw new Error("GitHub 502"); }
      if (path.endsWith("/comments")) comments.push(body);
      if (path.endsWith("/labels")) row.labels = method === "PUT" ? body.labels : [...row.labels, ...body.labels];
      if (method === "DELETE") {
        const name = decodeURIComponent(path.split("/").at(-1));
        if (!row.labels.includes(name)) throw Object.assign(new Error("GitHub 404"), { status: 404 });
        row.labels = row.labels.filter((l) => l !== name);
      }
      onWrite?.(row, method);
    },
    all: async (path) => (path.startsWith("/issues/") ? comments : []),
  };
  return gh;
}

test("a failed label after the deploy comment is repeated without a second comment", async () => {
  const row = issue(1, "merged");
  const gh = fakeGithub([row], /labels/);
  const step = { merged: [{ number: 9, sha: "a" }], next: "on-prod", contains: () => true, times: {} };
  await assert.rejects(advance(gh, row, { ...step, now: 1000 }), /502/);
  await advance(gh, row, { ...step, now: 9000 });
  assert.equal(gh.comments.length, 1);
  assert.ok(row.labels.includes("status:on-prod"));
  assert.equal(step.times[1].prod, 1000, "the first seen time is kept");
});

test("a failed cost label is repeated without a second comment", async () => {
  const row = issue(1, "on-prod", { state: "closed", closed_at: "2026-12-26T00:00:00Z", labels: ["queue", "cost:>50"] });
  const gh = fakeGithub([row], /labels/);
  const state = { costs: {} };
  const spent = (usd) => ({ perTask: { 20001: { usd } } });
  await assert.rejects(writeCost(gh, row, [], spent(4), state), /502/);
  assert.equal(state.costs[1].written, false);
  await writeCost(gh, row, [], spent(30), state);
  assert.equal(gh.comments.length, 1);
  assert.match(gh.comments[0].body, /стоимость \$4\.00/);
  assert.deepEqual([state.costs[1].total, state.costs[1].written, row.labels], [4, true, ["queue", "cost:<5"]]);
});

test("starting keeps the executor's own status and reports failures for a repeat", async () => {
  const rows = [issue(1, "needs-owner"), issue(3, "new")];
  assert.deepEqual(await markStarted(fakeGithub(rows), [1, 2, 3], () => {}), [2]);
  assert.ok(rows[0].labels.includes("status:needs-owner"));
  assert.ok(rows[1].labels.includes("status:in-progress"));
  assert.ok(!rows[1].labels.includes("status:new"));
});

test("a status the executor sets between two requests wins", async () => {
  for (const moment of ["DELETE", "POST"]) {
    const row = issue(1, "new");
    const gh = fakeGithub([row], null, (r, method) => { if (method === moment) r.labels = [...r.labels, "status:merged"]; });
    await markStarted(gh, [1]);
    assert.deepEqual(row.labels.filter((l) => l.startsWith("status:")), ["status:merged"], moment);
  }
});

test("a PR belongs to an Issue by the pr marker, then by its task id", () => {
  const pull = (number, ref, o = {}) => ({ number, title: "x", head: { ref }, state: "open", merged_at: null, merge_commit_sha: `s${number}`, ...o });
  const issues = [
    { number: 1, body: "<!-- task: 10069 -->\n\ntext" },
    { number: 2, body: "<!-- pr: 2624, 2628 -->" },
  ];
  const got = prsOf(issues, [
    pull(2602, "r10069-day-board"), pull(2624, "r10069-promo", { state: "closed", merged_at: "2026-12-26T10:00:00Z" }),
    pull(2628, "t3/filter", { state: "closed" }), pull(9, "t3/other"),
  ]);
  assert.deepEqual(got.get(10069), { open: [{ number: 2602, sha: "s2602" }], merged: [] });
  assert.deepEqual(got.get(20002), { open: [], merged: [{ number: 2624, sha: "s2624", at: "2026-12-26T10:00:00Z" }] });
});

test("an open PR named by an Issue keeps the dispatcher from building it again", () => {
  const tasks = [issueToTask({ number: 5, title: "Promo", state: "open", author_association: "OWNER", labels: ["queue", "status:new"], body: "<!-- pr: 2624 -->" })];
  const pull = { number: 2624, title: "Task 42 promo", head: "t3/promo" };
  const builds = (prs) => plan({ tasks, threads: [], prs }).launch.filter((l) => l.lane === "build").map((l) => l.task.id);
  assert.deepEqual(builds([pull]), [20005]);
  assert.deepEqual(builds(withNamedTask([pull], tasks)), []);
});

test("a t3/<id>- branch belongs to the task without a letter", () => {
  const got = prsOf([{ number: 134, body: "<!-- task: 9857 -->" }], [{ number: 2157, title: "fix", head: { ref: "t3/9857-dev-bot" }, state: "closed", merged_at: "2026-12-25T00:00:00Z", merge_commit_sha: "a" }]);
  assert.deepEqual(got.get(9857).merged.map((p) => p.number), [2157]);
});

test("one PR named by several Issues belongs to each of them", () => {
  const issues = [196, 197, 198].map((n) => issue(n, "merged", { body: "<!-- pr: 2698 -->" }));
  const got = prsOf(issues, [{ number: 2698, title: "x", head: { ref: "r20191-ai-limits" }, state: "closed", merged_at: "2026-12-27T22:13:32Z", merge_commit_sha: "a" }]);
  for (const i of issues) {
    const row = got.get(20000 + i.number);
    assert.deepEqual(row.merged.map((p) => p.number), [2698], `Issue ${i.number}`);
    row.merged[0].targets = ["web"];
    assert.equal(nextStatus({ status: "merged", ...row, contains: () => true }), "on-prod");
  }
});

test("a shared open PR stops every build and starts one finisher, not a done task's", () => {
  const task = (number, state = "open") => issueToTask(issue(number, "new", { state, body: "<!-- pr: 2698 -->" }));
  const tasks = [task(5, "closed"), task(6), task(7)];
  const pulls = withNamedTask([{ number: 2698, title: "x", head: "t3/shared" }], tasks);
  const { launch } = plan({ tasks, threads: [], prs: pulls });
  assert.deepEqual(launch.map((l) => [l.lane, l.task.id]), [["finish", 20006]]);
});

test("the report names merged work whose PR is not linked", () => {
  const issues = [issue(7, "merged"), issue(8, "merged"), issue(9, "on-localhost")];
  const prs = new Map([[20007, { open: [], merged: [] }], [20008, { open: [], merged: [{ number: 1 }] }], [20009, { open: [], merged: [] }]]);
  const section = reportBody({ issues, prs, repo: "o/r", now: 0 }).split("## ").find((s) => s.startsWith("Влитый PR не найден"));
  assert.match(section, /#7 /);
  assert.match(section, /#9 /);
  assert.doesNotMatch(section, /#8 /);
  assert.match(section, /<!-- pr: N -->/);
});

test("the executor of an Issue is told when to add the pr line", () => {
  const text = brief("build", issueToTask(issue(7, "new")), "abc");
  assert.match(text, /issues\.mjs link 7 /);
});

test("the link command adds a PR to the pr line once and keeps the text", async () => {
  let body = "<!-- task: 9857 -->\n\ntext";
  const gh = { call: async (path, o = {}) => { if (o.method === "PATCH") body = o.body.body; return { number: 7, body }; } };
  await linkPr(gh, { number: 7, body }, 2698);
  assert.equal(body, "<!-- task: 9857 -->\n\ntext\n\n<!-- pr: 2698 -->");
  await linkPr(gh, { number: 7, body }, 2710);
  await linkPr(gh, { number: 7, body }, 2698);
  assert.equal(body, "<!-- task: 9857 -->\n\ntext\n\n<!-- pr: 2698, 2710 -->");
  await assert.rejects(linkPr(gh, { number: 7, body }, NaN), /PR number/);
});

// Tasks 20006 and 20007 (and on) share the open PR 2698.
const sharing = (statuses, { labels = [], prs = [2698], ...input } = {}) => {
  const tasks = statuses.map((status, i) => issueToTask(issue(6 + i, status, { body: "<!-- pr: 2698 -->", labels: ["queue", `status:${status}`, ...(labels[i] ?? [])] })));
  const pulls = withNamedTask(prs.map((number) => ({ number, title: "x", head: "t3/shared" })), tasks);
  return plan({ tasks, threads: [], prs: pulls, ...input }).launch.map((l) => `${l.lane}:${l.task.id}`);
};

test("two started tasks with one open PR get one finisher", () => {
  assert.deepEqual(sharing(["in-progress", "in-progress"]), ["finish:20006"]);
});

test("a blocked task does not hide the one that can finish the shared PR", () => {
  for (const blocked of ["needs-owner", "backlog"]) assert.deepEqual(sharing([blocked, "new"]), ["finish:20007"], blocked);
  assert.deepEqual(sharing(["new", "in-progress"]), ["finish:20007"]);
});

test("a live thread or a manual chat of any task of the shared PR holds the whole group", () => {
  for (const title of ["R20007 · x", "V20007 · x"]) assert.deepEqual(sharing(["new", "in-progress"], { threads: [{ title, status: "running" }] }), [], title);
  assert.deepEqual(sharing(["new", "in-progress"], { labels: [[], ["manual"]] }), []);
});

test("a recent attempt on one task of the shared PR is not repeated through another", () => {
  const now = Date.now();
  assert.deepEqual(sharing(["new", "in-progress"], { now, state: { "finish:20006": now - 1000 } }), []);
  assert.deepEqual(sharing(["new", "new"], { now, state: { "fail:finish:20007": now - 1000 } }), []);
});

test("the report does not ask to link a PR that is linked and still open", () => {
  const prs = new Map([[20007, { open: [{ number: 12 }], merged: [] }], [20008, { open: [], merged: [] }]]);
  const section = reportBody({ issues: [issue(7, "merged"), issue(8, "merged")], prs, repo: "o/r", now: 0 }).split("## ").find((s) => s.startsWith("Влитый PR не найден"));
  assert.match(section, /#7 .*PR 12 ещё открыт/);
  assert.match(section, /#8 .*<!-- pr: N -->/);
});
