import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { costLabel, costLine, costOf, deployTargets, issueToTask, mergeQueue, nextStatus, reportBody, toArchive, withLabel } from "./issue-queue.mjs";
import { classifyCwd, withIssueIds } from "./usage-collect.mjs";

const issue = (number, status, extra = {}) => ({ number, title: `edit ${number}`, author_association: "OWNER", body: "", state: "open", labels: ["queue", `status:${status}`, "area:crm"], ...extra });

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
  assert.deepEqual(deployTargets(["docs/a.md", "tools/x.mjs"]), []);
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
