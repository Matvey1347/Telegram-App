// Development-only: moves that keep the Issue queue honest without a model. Pure
// functions; issues.mjs sync applies them. Rules: docs/agents/ISSUES_WORKFLOW.md.
import { TITLE_ID, labelValue, taskIdOf } from "./issue-queue.mjs";

export const MERGE_GRACE_MS = 2 * 3600_000;
export const MANUAL_GRACE_MS = 6 * 3600_000;
export const LIVE_STATUSES = ["running", "starting", "waiting", "limited"];

export const liveThreads = (threads) => threads.filter((t) => LIVE_STATUSES.includes(t.status) && !t.settledAt);

// A live thread leads a task when its title names the task or the Issue, or when it
// has linked one of the task's PRs (chats that handle several edits).
export function isLed(issue, threads, prNumbers = []) {
  const id = taskIdOf(issue);
  // Short bare numbers would match dates ("27.12"), so they need "#" or the R/V prefix.
  const bare = [id, issue.number].filter((n) => n >= 100);
  const named = new RegExp(`(?:#${issue.number}${bare.length ? `|(?<!\\d)(?:${bare.join("|")})` : ""})(?!\\d)`);
  return threads.some((t) => Number(TITLE_ID.exec(t.title)?.[1]) === id || named.test(t.title) ||
    (t.pullRequests ?? []).some((p) => prNumbers.includes(p.number)));
}

export const prCode = (merged) => merged.map((pr) => pr.number).sort((a, b) => a - b).join(",");

// A comment newer than the merge that says something is still to be done.
const UNFINISHED = /остал(ось|ись|ся|ась|ая|ые)|не (сделан|закрыт|готов|прош)|следующ\S+ (срез|часть|PR)|правка владельца|уточнение|заблокирован|блокер/i;

// True when an Issue left in "in-progress" has nothing to do but wait for the deploy.
// `comments` are GitHub comments; script comments carry a hidden <!-- key --> mark.
export function mergeFinished({ issue, open, merged, comments, led, now = Date.now() }) {
  if (issue.state !== "open" || labelValue(issue, "status") !== "in-progress" || led || open.length || !merged.length) return false;
  const last = Math.max(...merged.map((pr) => Date.parse(pr.at)));
  if (!(now - last > MERGE_GRACE_MS)) return false;
  if (/^\s*[-*] \[ \]/m.test(issue.body ?? "")) return false;
  const code = prCode(merged);
  // This code was already past "merged" once: somebody sent it back on purpose.
  if (comments.some((c) => ["auto-merged", "on-localhost", "on-prod"].some((k) => c.body?.includes(`<!-- ${k}:${code} -->`)))) return false;
  return !comments.some((c) => Date.parse(c.created_at) > last && !/<!-- [\w-]+:/.test(c.body) && UNFINISHED.test(c.body));
}

const hasLabel = (issue, name) => (issue.labels ?? []).some((l) => (l.name ?? l) === name);
// "manual" means a separate chat works on it; without such a chat it only hides the task.
export const manualAbandoned = ({ issue, led, now = Date.now() }) =>
  issue.state === "open" && hasLabel(issue, "manual") && !led && now - Date.parse(issue.updated_at) > MANUAL_GRACE_MS;

// The column of the GitHub board (Issue status) that matches the labels.
const COLUMN = { backlog: "Backlog", new: "Todo", "needs-owner": "Todo", "in-progress": "In progress", merged: "In review", "on-localhost": "In review", "on-prod": "In review" };
const CLOSING = ["Done", "Not planned", "Duplicate"];
// Returns the column to set, or null. A closed Issue only ever gets a closing
// column: an open one would reopen it.
export function boardMove(issue, current) {
  if (issue.state === "closed") return CLOSING.includes(current) ? null : issue.state_reason === "not_planned" ? "Not planned" : "Done";
  const want = COLUMN[labelValue(issue, "status")];
  return want && want !== current ? want : null;
}
