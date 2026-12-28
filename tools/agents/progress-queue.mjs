import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { prTaskId } from "./issue-queue.mjs";

const FILE = "progress-queue.json";

// This private snapshot contains no issue body or comments. It is written only
// after the dispatcher has successfully read the queue and open PRs.
export function writeQueueSnapshot({ dir, tasks, prs = [], now = new Date() }) {
  const pullByTask = new Map(prs.map((pr) => [pr.taskId ?? prTaskId(pr), pr.number]));
  const issuesByTask = new Map(tasks.filter((task) => task.issue).map((task) => [task.id, task.issue]));
  const knownTasks = new Map(tasks.map((task) => [task.id, task]));
  const rows = tasks.filter((task) => task.issue).map((task) => ({
    id: task.id, issue: task.issue, title: task.title, status: task.notPlanned ? "cancelled" : task.status === "blocked" && (task.labels ?? []).includes("status:backlog") && !(task.labels ?? []).includes("manual") ? "backlog" : task.status, order: task.order,
    labels: task.labels ?? [], pr: pullByTask.get(task.id) ?? null,
    blockedBy: (task.depends ?? []).map((id) => issuesByTask.get(id)).filter(Number.isInteger),
    unknownDependency: (task.depends ?? []).some((id) => !issuesByTask.has(id) && knownTasks.get(id)?.status !== "done"),
  }));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `.progress-queue-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, JSON.stringify({ readAt: now.toISOString(), tasks: rows }), { mode: 0o600, flag: "wx" });
    renameSync(temp, join(dir, FILE));
  } finally { rmSync(temp, { force: true }); }
}

export function readQueueSnapshot(dir) {
  try {
    const data = JSON.parse(readFileSync(join(dir, FILE), "utf8"));
    const statuses = new Set(["queued", "backlog", "in_progress", "accepting", "blocked", "done", "cancelled"]);
    const valid = (row) => Number.isInteger(row?.id) && Number.isInteger(row.issue) && typeof row.title === "string" &&
      statuses.has(row.status) && Number.isFinite(row.order) && Array.isArray(row.labels) && row.labels.every((label) => typeof label === "string") &&
      Array.isArray(row.blockedBy) && row.blockedBy.every(Number.isInteger) && typeof row.unknownDependency === "boolean" && (row.pr === null || Number.isInteger(row.pr));
    return typeof data.readAt === "string" && Number.isFinite(Date.parse(data.readAt)) && Array.isArray(data.tasks) && data.tasks.every(valid) ? data : null;
  } catch { return null; }
}
