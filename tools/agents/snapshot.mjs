// Development-only: keeps the newest JSON snapshot of progress and spend on the
// owner's Mac and builds the static progress site from it.
// The site is published to the private Railway host (progress.nexeloq.com);
// nothing here touches the Nexeloq or Groshly apps.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { costActions, costFlags } from "./cost-ratio.mjs";
import { summarizeBudget } from "./token-budget.mjs";
import { activityMap, summarizeHealth } from "./health.mjs";
import { STATE_DIR } from "./usage-collect.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
export const SNAP_DIR = join(STATE_DIR, "snapshots");
export const LOCAL_SNAP_DIR = join(STATE_DIR, "snapshots-local");
export const SITE_DIR = join(STATE_DIR, "site");
export const LOCAL_SITE_DIR = join(STATE_DIR, "site-local");
export const SITE_URL = process.env.NEXELOQ_PROGRESS_URL ?? "https://progress.nexeloq.com";
export const LOGOS = {
  nexeloq: "https://www.nexeloq.com/brand/nexeloq-pwa-192.png",
  groshly: "https://www.nexeloq.com/brand/groshly-icon.png",
};

const accountDisplayFields = [
  "label", "provider", "blocked", "skippedUntil", "weeklyPct", "fiveHourPct", "fableWeeklyPct",
  "weeklyResetsAt", "fiveHourResetsAt", "fableWeeklyResetsAt", "observedAt", "quotaSource", "quotaState",
  "error", "minFreeWeeklyPct", "minFreeFiveHourPct", "weeklyReserveLabel", "fableMaxWeeklyPct", "noFiveHour",
];
const displayAccounts = (accounts = []) => accounts.map((account) => ({
  ...Object.fromEntries(accountDisplayFields.filter((key) => Object.hasOwn(account, key)).map((key) => [key, account[key]])),
  ...(account.evening && { evening: {
    from: account.evening.from, to: account.evening.to, minFreeFiveHourPct: account.evening.minFreeFiveHourPct,
  } }),
}));

export function buildSnapshot({ tasks, state, deploys, plan, merges = [], fileCommits = {}, mainCommit, now = new Date(), queue = undefined, includeIssueTitles = false }) {
  const sections = new Set(["fix", "design", "feature", "automation"]);
  const sourceTasks = queue === undefined ? tasks : (queue?.tasks ?? []).map((task) => {
    const marked = (task.labels ?? []).filter((label) => label.startsWith("section:")).map((label) => label.slice(8));
    const section = marked.length === 1 && sections.has(marked[0]) ? marked[0] : "unassigned";
    return { id: task.id, issue: task.issue, title: includeIssueTitles ? task.title : `Задача #${task.id}`, project: "nexeloq", stage: 1,
      status: task.status, order: task.order, section, pr: task.pr ?? null,
      blockedReason: task.status !== "blocked" ? undefined : (task.labels ?? []).includes("status:needs-owner") ? "Ждёт ответа владельца" : (task.labels ?? []).includes("manual") ? "Выполняется вручную" : "Причина не указана",
      links: task.pr ? `PR #${Number(task.pr)}` : "", unknownDependency: Boolean(task.unknownDependency), ...(includeIssueTitles && { blockedBy: task.blockedBy ?? [] }), depends: [], origin: "owner", body: "" };
  });
  return {
    at: now.toISOString(),
    mainCommit,
    tasks: queue !== undefined && !includeIssueTitles
      ? sourceTasks.filter((task) => !["done", "cancelled"].includes(task.status)).map((task) => ({ id: task.id, issue: task.issue, status: task.blockedReason === "Ждёт ответа владельца" ? "needs-owner" : task.blockedReason === "Выполняется вручную" ? "manual" : task.status,
        order: task.order, section: task.section, pr: task.pr, unknownDependency: task.unknownDependency }))
      : sourceTasks.map(({ id, issue, title, project, stage, status, order, section, blockedBy, blockedReason, unknownDependency, origin = "owner", links, estimate, depends, body }) => ({ id, issue, title, project, stage, status, order, section, blockedReason, unknownDependency, ...(blockedBy && { blockedBy }), origin, links, estimate, depends, body })),
    ...(queue !== undefined && { queue: { available: Boolean(queue), readAt: queue?.readAt ?? null, completedCount: sourceTasks.filter((task) => task.status === "done").length } }),
    accounts: displayAccounts(state?.accounts),
    spend: { perTask: state?.perTask ?? {}, coordination: state?.coordination ?? null, unassignedDev: state?.unassignedDev ?? null, otherProjects: state?.otherProjects ?? null, t3: state?.t3Spend ?? null, t3Period: state?.t3PeriodSummary ?? null, reconciliation: state?.reconciliation ?? null, reconciliationError: state?.reconciliationError ?? null },
    budget: summarizeBudget(sourceTasks, state?.perTask ?? {}),
    health: summarizeHealth({ tasks: sourceTasks, perTask: state?.perTask ?? {}, activity: activityMap(sourceTasks, { fileCommits, merges }), now, detectStuck: queue === undefined }),
    deploys: deploys ?? null,
    merges,
    plan: [...(state ? [...costFlags(sourceTasks, state).flags, ...costActions(sourceTasks, state)] : []), ...(plan ?? [])],
  };
}

// Rebuild all task-derived fields before publication, including when a caller
// supplied a prebuilt snapshot; never copy private issue text into that output.
export function applyQueueSnapshot(snapshot, queue, { includeIssueTitles = false, publicOutput = false } = {}) {
  const state = { accounts: snapshot.accounts, perTask: snapshot.spend?.perTask ?? {} };
  const view = buildSnapshot({ tasks: [], state, queue, includeIssueTitles });
  const statuses = new Map((queue?.tasks ?? []).map((task) => [task.issue, task.status]));
  const tasks = publicOutput ? view.tasks.filter((task) => !["done", "cancelled"].includes(task.status)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((task) => ({
    id: task.id, issue: task.issue, status: task.blockedReason === "Ждёт ответа владельца" ? "needs-owner" : task.blockedReason === "Выполняется вручную" ? "manual" : task.status,
    section: task.section, unknownDependency: Boolean(task.unknownDependency), ...(includeIssueTitles && { title: task.title, blockedBy: (task.blockedBy ?? []).map((number) => ({ number, status: statuses.get(number) ?? "missing" })) }),
  })) : view.tasks.filter((task) => task.status !== "cancelled");
  return { ...snapshot, tasks, queue: view.queue, budget: view.budget, health: view.health, plan: [], merges: [] };
}

// Only the newest snapshot is stored, so storage does not grow. `keep` protects the
// published one the digest reads while a newer snapshot still waits for publication.
export function pruneSnapshots(dir, keep) {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir))
    if (f.endsWith(".json") && !keep.includes(f)) unlinkSync(join(dir, f));
}

// Keeps only the newest stored snapshot (names sort by time) and the site data that matches it.
// Run after a successful publish: the published file is the newest one, also when a pending
// snapshot was published instead of a new one.
export function keepNewestSnapshot(snapDir, siteData) {
  if (!existsSync(snapDir)) return null;
  const newest = readdirSync(snapDir).filter((f) => f.endsWith(".json")).sort().at(-1);
  if (!newest) return null;
  pruneSnapshots(snapDir, [newest]);
  pruneSnapshots(siteData, [newest, "index.json"]);
  return newest;
}

export function saveSnapshot(snap, dir = SNAP_DIR, { keep = [] } = {}) {
  mkdirSync(dir, { recursive: true });
  const name = `${snap.at.replaceAll(":", "-")}.json`;
  const temp = join(dir, `${name}.${process.pid}.tmp`);
  writeFileSync(temp, `${JSON.stringify(snap)}\n`, { mode: 0o600 });
  renameSync(temp, join(dir, name));
  pruneSnapshots(dir, [name, ...keep]);
  return name;
}

const summary = (s) => {
  const usd = Object.values(s.spend?.perTask ?? {}).reduce((sum, r) => sum + (r.usd ?? 0), 0);
  const count = (st) => st === "done" && s.queue ? s.queue.completedCount : s.tasks.filter((t) => t.status === st).length;
  return { done: count("done"), accepting: count("accepting"), in_progress: count("in_progress"), queued: count("queued"), total: s.tasks.length, usd: Math.round(usd) };
};

// Static site: index.html + brand icons + data/index.json + one file per stored snapshot.
export function buildSite({ snapDir = SNAP_DIR, out = SITE_DIR } = {}) {
  const data = join(out, "data");
  mkdirSync(data, { recursive: true });
  const files = existsSync(snapDir) ? readdirSync(snapDir).filter((f) => f.endsWith(".json")).sort() : [];
  const index = [];
  for (const f of files) {
    const snap = JSON.parse(readFileSync(join(snapDir, f), "utf8"));
    writeFileSync(join(data, f), JSON.stringify({ ...snap, accounts: displayAccounts(snap.accounts) }));
    index.push({ file: f, at: snap.at, ...summary(snap) });
  }
  index.sort((a, b) => a.at.localeCompare(b.at));
  pruneSnapshots(data, files);
  writeFileSync(join(data, "index.json"), JSON.stringify(index));
  copyFileSync(join(HERE, "progress-site", "index.html"), join(out, "index.html"));
  mkdirSync(join(out, "brand"), { recursive: true });
  copyFileSync(join(ROOT, "apps", "web", "public", "brand", "nexeloq-pwa-192.png"), join(out, "brand", "nexeloq.png"));
  copyFileSync(join(ROOT, "apps", "web", "public", "brand", "groshly-icon.png"), join(out, "brand", "groshly.png"));
  copyFileSync(join(HERE, "progress-site", "manifest.webmanifest"), join(out, "manifest.webmanifest"));
  for (const asset of ["claude.svg", "codex.svg", "progress-64.png", "progress-180.png", "progress-192.png", "progress-512.png"]) {
    copyFileSync(join(HERE, "progress-site", "brand", asset), join(out, "brand", asset));
  }
  return { out, snapshots: files.length, latest: index.at(-1) };
}

