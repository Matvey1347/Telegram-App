#!/usr/bin/env node
// Development-only: task queue, owner digest and subscription-limit ledger.
// Reads tasks/*.md and tasks/usage/*.json; never runs in production.
// Rules: docs/agents/PROGRESS_AND_USAGE.md.
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { costFlags, proposeSavingTask } from "./cost-ratio.mjs";
import { planEvidence, renderPlanEvidence } from "./plan-evidence.mjs";
import { INLINE_LOGOS, renderOwnerDigest } from "./digest-html.mjs";
import { LAUNCHD_LABEL, isPublisherCheckout, launchdPlist, progressHostPublisher, refreshCheckout, watchTick } from "./progress-publisher.mjs";
import { LOCAL_SITE_DIR, LOCAL_SNAP_DIR, SITE_DIR, SITE_URL, SNAP_DIR, applyQueueSnapshot, buildSite, buildSnapshot, keepNewestSnapshot, pruneSnapshots, saveSnapshot } from "./snapshot.mjs";
import { activityMap, summarizeHealth } from "./health.mjs";
import { summarizeBudget } from "./token-budget.mjs";
import { periodDays } from "./usage-reconcile.mjs";
import { USAGE_FILE, collect, collectWithQuotaReads, readConfig, readHistory, readUsageState, saveUsageState } from "./usage-collect.mjs";
import { readQueueSnapshot } from "./progress-queue.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const STATUSES = {
  done: { label: "проверено на проде", color: "#3fa34d" },
  accepting: { label: "на проде, идёт проверка агентом", color: "#4a90d9" },
  in_progress: { label: "в работе", color: "#e0a526" },
  queued: { label: "в очереди", color: "#c9ced6" },
  backlog: { label: "в бэклоге", color: "#c9ced6" },
  blocked: { label: "заблокировано: 2 раунда ревью без мержа или блокер", color: "#e05a4f" },
};
export const PROJECTS = { nexeloq: "Nexeloq", groshly: "Groshly" };
export const STAGES = { 1: "Этап 1 · починка существующего", 2: "Этап 2 · новый функционал", 3: "Этап 3 · AI-автоматизация" };
// Who created the task. Shown on the site and in the digest for non-owner tasks.
export const ORIGINS = { owner: "", coordinator: "создана координатором", agent: "найдено исполнителем" };
export const PROVIDERS = ["claude", "codex"];
export const RESERVE_PCT = 10; // weekly limit kept for the owner's own work

export function parseTask(text, file = "?") {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${file}: no front matter`);
  const t = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    const raw = line.slice(i + 1).trim();
    t[key] = raw.startsWith("[")
      ? raw.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean).map(Number)
      : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
  }
  for (const k of ["id", "title", "project", "stage", "status", "order"])
    if (t[k] === undefined || t[k] === "") throw new Error(`${file}: missing ${k}`);
  if (!STATUSES[t.status]) throw new Error(`${file}: unknown status ${t.status}`);
  if (!PROJECTS[t.project]) throw new Error(`${file}: unknown project ${t.project}`);
  if (!STAGES[t.stage]) throw new Error(`${file}: unknown stage ${t.stage}`);
  if (t.origin !== undefined && !(t.origin in ORIGINS)) throw new Error(`${file}: unknown origin ${t.origin}`);
  return { depends: [], links: "", estimate: 0, origin: "owner", ...t, body: m[2].trim() };
}

export function loadTasks(dir = join(ROOT, "tasks")) {
  const tasks = readdirSync(dir)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .map((f) => parseTask(readFileSync(join(dir, f), "utf8"), f));
  const ids = new Set();
  for (const t of tasks) {
    if (ids.has(t.id)) throw new Error(`duplicate task id ${t.id}`);
    ids.add(t.id);
  }
  return tasks.sort((a, b) => a.stage - b.stage || a.order - b.order);
}

// One source for site, digest and spend: tasks/ of the main branch, read from
// git (never from the worktree the command runs in), so every caller sees the same set.
export const TASKS_REF = () => process.env.NEXELOQ_TASKS_REF ?? "origin/main";
export const gitRun = (args, root = ROOT) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
// A missing ref (fresh clone, no remote) falls back to local `main`; a task file that
// does not parse is skipped with a warning so one typo cannot stop the site and the email.
export function loadMainTasks(ref = TASKS_REF(), root = ROOT) {
  const refs = [ref, "main"];
  const files = [];
  let use = ref;
  for (const r of refs) {
    try {
      files.push(...gitRun(["ls-tree", "--name-only", `${r}:tasks/`], root).split("\n").filter((f) => f.endsWith(".md") && f !== "README.md"));
      use = r;
      break;
    } catch {}
  }
  if (!files.length) throw new Error(`no tasks/ in ${refs.join(" or ")}`);
  if (use !== ref) console.error(`tasks: ${ref} not found, using ${use}`);
  const tasks = [];
  for (const f of files) {
    try { tasks.push(parseTask(gitRun(["show", `${use}:tasks/${f}`], root), f)); } catch (e) { console.error(`tasks: skipped ${f}: ${e.message}`); }
  }
  if (new Set(tasks.map((t) => t.id)).size !== tasks.length) throw new Error(`duplicate task id in ${ref}`);
  return tasks.sort((a, b) => a.stage - b.stage || a.order - b.order);
}
// Latest main SHA, fetched quietly; "" when offline so a publish never fails on the network.
export function mainSha(ref = TASKS_REF()) {
  if (!/^[0-9a-f]{40}$/.test(ref)) {
    try { execFileSync("git", ["-C", ROOT, "fetch", "--quiet", "origin", "main"], { stdio: "ignore", timeout: 20_000 }); } catch {}
  }
  try { return gitRun(["rev-parse", ref]).trim(); } catch { return ""; }
}

export function mergedPullRequests(ref = TASKS_REF(), root = ROOT) {
  try {
    const fields = gitRun(["log", "--first-parent", "--merges", "-z", "--format=%cs%x00%s%x00%b", ref], root).split("\0");
    const merges = [];
    for (let i = 0; i + 2 < fields.length; i += 3) {
      const [date, subject, body] = fields.slice(i, i + 3);
      const number = /^Merge pull request #(\d+) from /.exec(subject)?.[1];
      if (number) merges.push({ number: Number(number), date, title: body.trim().split("\n")[0] || subject });
    }
    return merges;
  } catch {
    return [];
  }
}

// Last commit date per task file on main (status changes land there).
export function taskFileCommits(tasks, ref = TASKS_REF(), root = ROOT) {
  const out = {};
  try {
    const log = gitRun(["log", "--name-only", "--format=%x00%cI", ref, "--", "tasks"], root).split("\0").slice(1);
    for (const chunk of log) {
      const [date, ...files] = chunk.trim().split("\n");
      for (const f of files) {
        const id = /^tasks\/(\d+)-/.exec(f)?.[1];
        if (id && !out[id]) out[id] = date;
      }
    }
  } catch {}
  // Executor branches (any ref): commits titled "R<id> ..." are movement too.
  try {
    const log = gitRun(["log", "--all", "--since=14 days ago", "--format=%cI%x00%s"], root).split("\n");
    for (const line of log) {
      const [date, subject = ""] = line.split("\0");
      const id = /^R(\d+)\b/.exec(subject)?.[1];
      if (id && (!out[id] || date > out[id])) out[id] = date;
    }
  } catch {}
  return out;
}

export function loadUsage(dir = join(ROOT, "tasks", "usage")) {
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  return files.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
}

const count = (list, status) => list.filter((t) => t.status === status).length;

// Spend is in percentage points of each provider's weekly limit.
export function summarizeUsage(tasks, usage) {
  const spend = usage.filter((u) => u.kind === "spend");
  const latest = {};
  for (const s of usage.filter((u) => u.kind === "snapshot"))
    if (!latest[s.provider] || s.at > latest[s.provider].at) latest[s.provider] = s;
  const perTask = new Map();
  for (const u of spend) {
    const row = perTask.get(u.task) ?? { claude: 0, codex: 0, rework: 0, plan: {} };
    row[u.provider] += u.weeklyPct ?? 0;
    if (u.role === "review" || u.role === "fix") row.rework += u.weeklyPct ?? 0;
    if (u.role === "plan") row.plan[u.provider] = (row.plan[u.provider] ?? 0) + (u.weeklyPct ?? 0);
    perTask.set(u.task, row);
  }
  const flags = [];
  for (const p of PROVIDERS) {
    const used = latest[p]?.weeklyUsedPct;
    if (used === undefined) flags.push(`${p}: нет свежего снимка лимитов, ввести вручную (progress.mjs snapshot).`);
    else if (used >= 100 - RESERVE_PCT) flags.push(`${p}: использовано ${used}% недели, это резерв владельца. Новые задачи на ${p} не запускать.`);
    else if (used >= 100 - RESERVE_PCT - 15) flags.push(`${p}: использовано ${used}%, до резерва ${100 - RESERVE_PCT - used} п.п.`);
  }
  for (const t of tasks) {
    const r = perTask.get(t.id);
    if (!r) continue;
    const total = r.claude + r.codex;
    if (t.estimate && total > t.estimate * 1.5)
      flags.push(`#${t.id} ${t.title}: потрачено ${round(total)} п.п. при оценке ${t.estimate}.`);
    if (total > 0 && r.rework / total > 0.4)
      flags.push(`#${t.id}: ${Math.round((r.rework / total) * 100)}% ушло на ревью и переделки, ТЗ слабое.`);
    if ((r.plan.codex ?? 0) > 2)
      flags.push(`#${t.id}: Codex потратил ${round(r.plan.codex)} п.п. на план. План дешевле делать Claude, реализацию отдавать Codex.`);
  }
  return { latest, perTask, flags };
}

const round = (n) => Math.round(n * 10) / 10;
// Accounts that delegate.mjs skips after a usage-limit error (limits.json).
function markSkipped(state) {
  if (!state) return;
  let exhausted = {};
  try {
    exhausted = JSON.parse(readFileSync(join(dirname(USAGE_FILE), "limits.json"), "utf8")).exhausted ?? {};
  } catch {}
  const now = Date.now();
  for (const a of state.accounts) {
    const until = (a.instances ?? []).map((i) => exhausted[i]).filter((t) => t > now).sort((x, y) => x - y)[0];
    if (until) a.skippedUntil = new Date(until).toISOString();
  }
}

// The owner email: digest-html.mjs. Manual spend records still add flags.
export function renderDigest({ tasks, queue = null, usage = [], state = null, activity, history = [], deploys = null, now = new Date(), logos, publication, mainCommit, snapshotAt }) {
  if (queue) tasks = tasks.filter((t) => t.status !== "done").map((t) => ({ ...t, title: t.title ?? `Задача #${t.issue ?? t.id}`, project: t.project ?? "nexeloq", stage: t.stage ?? 1, status: t.status === "needs-owner" ? "blocked" : t.status, depends: t.depends ?? [], body: t.body ?? "", links: t.links ?? "" }));
  const flags = summarizeUsage(tasks, usage).flags.filter((f) => !/нет свежего снимка/.test(f));
  const cost = costFlags(tasks, state).flags;
  const health = state?.perTask ? summarizeHealth({ tasks, perTask: state.perTask, activity, now, detectStuck: !queue }).lines.map((l) => `Бюджет и застревание: ${l}`) : [];
  const notes = [...cost, ...health, ...flags].filter(Boolean).join("\n");
  return renderOwnerDigest({ tasks, queue, state, history, deploys, notes, now, logos, publication, mainCommit, snapshotAt });
}

export function roadmapTable(tasks) {
  const rows = tasks.map((t) => `| ${t.id} | ${PROJECTS[t.project]} | ${t.stage} | ${t.title} | ${STATUSES[t.status].label} | ${t.links || "—"} | ${t.depends.length ? t.depends.join(", ") : "—"} |`);
  return ["| # | Проект | Этап | Задача | Статус | Issue / PR | Зависит от |", "|---|---|---|---|---|---|---|", ...rows].join("\n");
}

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++)
    if (argv[i].startsWith("--")) o[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? true : argv[++i];
  return o;
}
const num = (v) => (v === undefined || v === true ? undefined : Number(v));

function writeRecord(rec) {
  const dir = join(ROOT, "tasks", "usage");
  mkdirSync(dir, { recursive: true });
  const name = `${rec.at.slice(0, 10)}-${rec.kind}-${rec.task ?? rec.provider}-${randomBytes(3).toString("hex")}.json`;
  writeFileSync(join(dir, name), JSON.stringify(rec, null, 2) + "\n");
  console.log(`tasks/usage/${name}`);
}

export function readPublication(dir) {
  const file = join(dir, "site-publication.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
}

// The snapshot the site shows: the email reads the same JSON, so counts and spend
// cannot differ from the site. Null when nothing was ever published.
const snapshotFile = (at) => `${at.replaceAll(":", "-")}.json`;

export function readPublishedSnapshot(publication, snapDir = SNAP_DIR) {
  if (!publication?.publishedAt) return null;
  try { return JSON.parse(readFileSync(join(snapDir, snapshotFile(publication.publishedAt)), "utf8")); } catch { return null; }
}

// Last checkout update of the watcher, read by the owner; a stale checkout is never silent.
function recordCheckout(dir, result) {
  const state = { ...result, at: new Date().toISOString() };
  writeFileSync(join(dir, "checkout-status.json"), JSON.stringify(state), { mode: 0o600 });
}

// The last failed checkout update, if any, for the owner's digest (null when it is current).
function readCheckoutError(dir) {
  try {
    const state = JSON.parse(readFileSync(join(dir, "checkout-status.json"), "utf8"));
    return state.ok === false ? state : null;
  } catch { return null; }
}

function recordPublication(dir, state) {
  const file = join(dir, "site-publication.json");
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
  renameSync(temp, file);
}

function publish({ dir, deploy = true, signature, mainCommit } = {}) {
  // Only the designated checkout deploys; a local build never touches the published snapshots.
  if (deploy && !isPublisherCheckout(ROOT)) return "not-publisher";
  const { out, snapshots, latest } = buildSite(deploy ? {} : { out: LOCAL_SITE_DIR, snapDir: LOCAL_SNAP_DIR });
  console.error(`site: ${snapshots} snapshots in ${out}`);
  if (!deploy) return "built";
  const previous = readPublication(dir);
  const pending = { at: latest?.at, reason: "pending", signature, mainCommit };
  recordPublication(dir, { ...previous, pending });
  const hostResult = progressHostPublisher()(out);
  console.error(`progress host: ${hostResult}`);
  if (hostResult !== "host-published") {
    pending.reason = "deploy-failed";
    recordPublication(dir, { ...previous, pending });
    console.error(`site: ${pending.reason}; local snapshot ${pending.at ?? "unknown"}; last published snapshot ${previous.publishedAt ?? "unknown"}`);
    return pending.reason;
  }
  recordPublication(dir, { publishedAt: latest?.at, publishedMainCommit: mainCommit });
  if (latest) {
    pruneSnapshots(SNAP_DIR, [latest.file]);
    buildSite(); // the previous snapshot also leaves site/data
  }
  console.error(`site deployed: ${SITE_URL}`);
  return "published";
}

// A short or unusable T3 report must not erase the last valid 30-day
// reconciliation: keep the published one with its own dates and read time. The
// longer reconciliation is kept too, and a shorter one replaces it only after a week.
const KEEP_LONGER_MS = 7 * 86_400_000;
export function keepPublishedT3(snap, readPublished) {
  const { t3, reconciliation: fresh } = snap.spend ?? {};
  if (t3?.byProvider && fresh && periodDays(fresh) >= 90) return snap;
  const published = readPublished()?.spend;
  if (!t3?.byProvider && published?.t3?.byProvider) snap.spend = { ...snap.spend, t3: published.t3 };
  const kept = published?.reconciliation;
  if (kept && (!fresh || (periodDays(kept) > periodDays(fresh) && Date.parse(snap.at) - Date.parse(kept.readAt) < KEEP_LONGER_MS)))
    snap.spend = { ...snap.spend, reconciliation: kept };
  return snap;
}

export function siteSignature({ tasks, spend, merges = [], queue = null }) {
  const cents = (usd) => Math.round((usd ?? 0) * 100);
  const totals = (row) => row && [
    cents(row.usd), cents(row.usdClaude), cents(row.usdCodex), cents(row.usdReview),
    Object.entries(row.models ?? {}).sort().map(([model, usd]) => [model, cents(usd)]),
  ];
  const t3 = spend.t3;
  return JSON.stringify([
    queue && [queue.available, queue.completedCount],
    tasks.map(({ id, status, origin, title, links, order, section, blockedBy, unknownDependency }) => [id, status, origin, title, links, order, section, blockedBy, unknownDependency]),
    merges,
    Object.entries(spend.perTask).sort().map(([id, row]) => [id, totals(row)]),
    totals(spend.coordination),
    totals(spend.unassignedDev),
    totals(spend.otherProjects),
    spend.reconciliationError ?? null,
    spend.t3Period && [spend.t3Period.sinceDay, spend.t3Period.untilDay, cents(spend.t3Period.totalUsd)],
    spend.reconciliation && [spend.reconciliation.sinceDay, spend.reconciliation.untilDay,
      ...["tasksUsd", "coordinationUsd", "unassignedUsd", "otherUsd", "undatedUsd", "missingUsd", "excessUsd"].map((key) => cents(spend.reconciliation[key])),
      spend.reconciliation.incomplete, spend.reconciliation.uncertainTokens,
      Object.entries(spend.reconciliation.models ?? {}).sort().map(([model, row]) => [model, cents(row.localUsd), row.t3Usd == null ? null : cents(row.t3Usd), row.tokens, row.unpricedTokens, row.priceStatus]),
      Object.entries(spend.reconciliation.byTask ?? {}).sort().map(([id, row]) => [id, cents(row.usd), row.tokens]),
      (spend.reconciliation.undated ?? []).map((row) => [row.task, row.model, row.tokens, cents(row.usd), row.certain])],
    t3 && [t3.sinceDay, t3.untilDay, t3.timeZone ?? null, Object.entries(t3.byProvider).sort()
      .map(([provider, row]) => [provider, cents(row.usd), row.unpricedRecords])],
  ]);
}

// Atomic single-flight lock ("wx" fails if the file exists). A lock older than 10
// minutes is left by a dead process. Replacing it takes a second "wx" guard and
// re-checks the age under it, so nobody removes a lock another caller just created.
export function acquireLock(lock) {
  const create = (file) => {
    try { writeFileSync(file, String(process.pid), { flag: "wx" }); return true; }
    catch (e) { if (e.code === "EEXIST") return false; throw e; }
  };
  const isStale = (file) => Date.now() - statSync(file).mtimeMs >= 10 * 60_000;
  if (create(lock)) return true;
  const guard = `${lock}.takeover`;
  try {
    if (!create(guard)) {
      if (isStale(guard)) unlinkSync(guard); // the next call takes over
      return false;
    }
    try {
      if (!isStale(lock)) return false;
      unlinkSync(lock);
      return create(lock);
    } finally { unlinkSync(guard); }
  } catch { return false; }
}

// Event-driven site refresh: fresh limits and spend, one snapshot, one deploy.
// Called by delegate.mjs, the coordinator and the watcher. The published snapshot is
// saved at most once per hour (owner decision, task 114); a failed publication retries
// after 15 minutes, local builds keep a 15-minute gap. --force only skips the
// "unchanged" check. Single-flight, so bursts cost one deploy.
export function publishNow({ tasks = null, minGapMs, force = false, deploy = true, snapshot = null, sha = null } = {}) {
  if (deploy && !isPublisherCheckout(ROOT)) return "not-publisher";
  const dir = join(process.env.NEXELOQ_AGENT_STATE ?? join(homedir(), ".config", "nexeloq-agents"));
  const config = readConfig(dir);
  const stamp = join(dir, deploy ? "site-last-publish" : "site-last-local-build");
  const lock = join(dir, "site-publish.lock");
  mkdirSync(dir, { recursive: true });
  const shaStamp = join(dir, "site-last-main-sha");
  sha ??= mainSha();
  const mainMoved = !!sha && (!existsSync(shaStamp) || readFileSync(shaStamp, "utf8") !== sha);
  if (!acquireLock(lock)) return "busy";
  try {
    // Read under the lock: a finished publication must not be seen as older than it is.
    const previous = readPublication(dir);
    const attempt = join(dir, "site-last-attempt");
    const gapOf = (usual) => minGapMs ?? usual * 60_000;
    const recent = (file, gap) => gap > 0 && existsSync(file) && Date.now() - statSync(file).mtimeMs < gap;
    // A pending failure is paced by its last attempt only, also inside the hour.
    if ((!(deploy && previous.pending) && recent(stamp, gapOf(deploy ? 60 : 15))) || (deploy && recent(attempt, gapOf(15)))) return "throttled";
    if (!snapshot) {
      tasks ??= loadMainTasks(sha || TASKS_REF());
      const state = collect({ tasks, config });
      if (deploy) saveUsageState(state);
      snapshot = buildSnapshot({ tasks, state, merges: mergedPullRequests(sha || TASKS_REF()), fileCommits: taskFileCommits(tasks, sha || TASKS_REF()), mainCommit: sha });
    }
    if (config.issueQueue) {
      const queue = readQueueSnapshot(dir);
      snapshot = applyQueueSnapshot(snapshot, queue, { includeIssueTitles: !deploy || config.progressIssueTitles !== false, publicOutput: deploy });
    }
    const snap = snapshot;
    keepPublishedT3(snap, () => readPublishedSnapshot(previous));
    const localSigFile = join(dir, "site-last-local-signature");
    const { at: _at, ...localData } = snap;
    const localSig = JSON.stringify(localData);
    if (!deploy && !force && existsSync(localSigFile) && readFileSync(localSigFile, "utf8") === localSig) {
      writeFileSync(stamp, snap.at);
      return "unchanged";
    }
    // Skip the deploy when nothing a viewer can see changed, .
    const sig = siteSignature(snap);
    const sigFile = join(dir, "site-last-signature");
    const keepPending = deploy && previous.pending?.signature === sig && previous.pending.mainCommit === sha;
    if (!force && deploy && !mainMoved && !previous.pending && existsSync(sigFile) && readFileSync(sigFile, "utf8") === sig) { writeFileSync(stamp, snap.at); return "unchanged"; }
    const keep = deploy && previous.publishedAt ? [snapshotFile(previous.publishedAt)] : [];
    if (!keepPending) saveSnapshot(snap, deploy ? SNAP_DIR : LOCAL_SNAP_DIR, { keep });
    if (deploy) writeFileSync(attempt, snap.at);
    const result = publish({ dir, deploy, signature: sig, mainCommit: sha });
    if (result === "published" || result === "built") writeFileSync(stamp, snap.at);
    if (!deploy && result === "built") writeFileSync(localSigFile, localSig);
    if (result !== "published") return result;
    // Only the snapshot just published is kept (owner decision 2026-12-22): older ones go from
    // the snapshot store and the site data, so storage does not grow with every publication.
    if (deploy) keepNewestSnapshot(SNAP_DIR, join(SITE_DIR, "data"));
    writeFileSync(sigFile, sig);
    if (sha) writeFileSync(shaStamp, sha);
    return "published";
  } finally {
    try { unlinkSync(lock); } catch {}
  }
}

// Per-model spend (API-price equivalent) over tasks: totals, task counts and
// dollars per closed task, so the coordinator can pick models by evidence.
export function summarizeModels(tasks, perTask) {
  const out = {};
  for (const t of tasks) {
    const spend = perTask[t.id] ?? perTask[String(t.id)];
    if (!spend) continue;
    for (const [model, usd] of Object.entries(spend.models ?? {})) {
      const m = (out[model] ??= { usd: 0, tasks: 0, closed: 0, byStatus: {} });
      m.usd += usd;
      m.tasks += 1;
      if (t.status === "done" || t.status === "accepting") m.closed += 1;
      m.byStatus[t.status] = (m.byStatus[t.status] ?? 0) + usd;
    }
  }
  for (const m of Object.values(out)) {
    m.usd = Math.round(m.usd * 100) / 100;
    m.usdPerTask = Math.round((m.usd / Math.max(1, m.tasks)) * 100) / 100;
    m.usdPerClosedTask = m.closed ? Math.round((m.usd / m.closed) * 100) / 100 : null;
  }
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1].usd - a[1].usd));
}

async function main([cmd, ...rest]) {
  const o = args(rest);
  // Same main SHA for every command that builds numbers (site, digest, spend).
  const sha = ["digest", "site", "collect", "models", "usage"].includes(cmd) ? mainSha() : "";
  const dir = dirname(USAGE_FILE);
  const at = new Date().toISOString();
  if (cmd === "digest") {
    const tasks = loadMainTasks(sha || TASKS_REF());
    const config = readConfig(dir);
    const state = o["no-collect"] ? readUsageState() : await collectWithQuotaReads({ tasks, config: readConfig() });
    if (state && !o["no-collect"]) saveUsageState(state);
    markSkipped(state);
    const deploys = o.deploys ? JSON.parse(readFileSync(o.deploys, "utf8")) : null;
    const logos = o.out ? INLINE_LOGOS : undefined;
    const activity = activityMap(tasks, { fileCommits: taskFileCommits(tasks, sha || TASKS_REF()), merges: mergedPullRequests(sha || TASKS_REF()) });
    const plan = config.issueQueue ? [] : renderDigest({ tasks, state, activity, now: new Date(at) }).plan;
    let snap = buildSnapshot({ tasks, state, deploys, plan, merges: mergedPullRequests(sha || TASKS_REF()), fileCommits: taskFileCommits(tasks, sha || TASKS_REF()), mainCommit: sha, now: new Date(at) });
    if (config.issueQueue) snap = applyQueueSnapshot(snap, readQueueSnapshot(dir), { includeIssueTitles: config.progressIssueTitles !== false, publicOutput: true });
    if (!o["no-snapshot"]) saveSnapshot(snap, LOCAL_SNAP_DIR);
    if (o.publish) console.error(`site: ${publishNow({ snapshot: o["no-snapshot"] ? null : snap, sha })}`);
    // Counts and spend come from the snapshot the site shows, also after a failed or capped
    // publication; without any publication the local data is used and labelled as such.
    const publication = { ...readPublication(dir), checkoutError: readCheckoutError(dir) };
    const candidate = readPublishedSnapshot(publication);
    const published = config.issueQueue && !candidate?.queue ? null : candidate;
    const accounts = published?.accounts?.map((row) => ({
      ...row,
      id: state?.accounts?.find((a) => a.provider === row.provider && a.label === row.label)?.id,
    }));
    const shown = published ? {
      tasks: published.tasks, queue: published.queue,
      state: { accounts, perTask: published.spend?.perTask, coordination: published.spend?.coordination, otherProjects: published.spend?.otherProjects },
    } : { tasks: snap.tasks, queue: snap.queue, state };
    const input = { ...shown, usage: loadUsage(), history: readHistory(), deploys, logos, now: new Date(at), mainCommit: published ? published.mainCommit : sha, snapshotAt: published?.at ?? snap.at, publication: { ...publication, unpublished: !published } };
    const { subject, html } = renderDigest(input);
    if (o.out) {
      writeFileSync(o.out, html);
      // Inline logo attachments for Gmail send_message, in cid order (att0, att1).
      const png = (f) => readFileSync(join(ROOT, "tools", "agents", "progress-site", "brand", f)).toString("base64");
      const attachments = [["nexeloq-64.png", "Nexeloq.png"], ["groshly-64.png", "Groshly.png"]].map(([f, filename]) => ({ filename, mimeType: "image/png", inline: true, content: png(f) }));
      writeFileSync(o.out.replace(/\.html?$/, "") + ".attachments.json", JSON.stringify(attachments));
    }
    console.log(o.out ? subject : html);
  } else if (cmd === "site") {
    const deploy = !o["no-deploy"];
    if (deploy && !isPublisherCheckout(ROOT)) { console.error("site: not-publisher"); return; }
    const snapshot = o.snapshot ? buildSnapshot({ tasks: loadMainTasks(sha || TASKS_REF()), state: readUsageState(), merges: mergedPullRequests(sha || TASKS_REF()), mainCommit: sha }) : null;
    const result = deploy || snapshot ? publishNow({ deploy, snapshot, sha }) : publish({ dir, deploy });
    console.error(`site: ${result}`);
  } else if (cmd === "collect") {
    const state = await collectWithQuotaReads({ tasks: loadMainTasks(), config: readConfig() });
    saveUsageState(state);
    console.log(JSON.stringify(state, null, 2));
  } else if (cmd === "roadmap") {
    // The table is not committed (every status PR conflicted on it). Loading the tasks
    // validates them for CI; the table is printed only on request.
    const tasks = loadTasks();
    if (o.print) console.log(roadmapTable(tasks));
    else console.log(`${tasks.length} tasks are valid; the table is not stored in docs/ROADMAP.md, use --print`);
  } else if (cmd === "log") {
    if (!PROVIDERS.includes(o.provider) || o.task === undefined) throw new Error("log needs --task and --provider claude|codex");
    writeRecord({ kind: "spend", at, task: Number(o.task), provider: o.provider, role: o.role ?? "impl", model: o.model, weeklyPct: num(o.weekly), fiveHourPct: num(o["five-hour"]), minutes: num(o.minutes), source: o.source ?? "manual", note: o.note });
  } else if (cmd === "snapshot") {
    if (!PROVIDERS.includes(o.provider)) throw new Error("snapshot needs --provider claude|codex");
    writeRecord({ kind: "snapshot", at, provider: o.provider, weeklyUsedPct: num(o["weekly-used"]), fiveHourUsedPct: num(o["five-hour-used"]), resetsAt: o.resets, source: o.source ?? "manual" });
  } else if (cmd === "publish") {
    console.error(`site: ${publishNow({ force: !!o.force, deploy: !o["no-deploy"] })}`);
  } else if (cmd === "watch") {
    // Polls the origin/main ref every 5 minutes (a git fetch is the only idle work); collection
    // and deploy happen only when the SHA moved or a failed publication is pending.
    const deploy = !o["no-deploy"];
    if (deploy && !isPublisherCheckout(ROOT)) { console.error("site: not-publisher"); return; }
    const shaFile = join(dir, "site-last-main-sha");
    const tick = () => {
      try {
        if (!deploy) { console.error(`site: ${publishNow({ deploy })}`); return; }
        // The watcher's own checkout must follow origin/main, or it keeps publishing old code.
        // A failed update is recorded (stderr goes to /dev/null under launchd), not dropped.
        // The launchd wrapper already updated the checkout; NEXELOQ_SKIP_CHECKOUT_REFRESH=1 is for fixtures.
        const checkout = process.env.NEXELOQ_SKIP_CHECKOUT_REFRESH === "1" ? { ok: true, moved: false } : refreshCheckout(ROOT);
        if (process.env.NEXELOQ_SKIP_CHECKOUT_REFRESH !== "1") recordCheckout(dir, checkout);
        // A failed update is not published with old code under a new SHA: the reason is recorded
        // and shown in the digest, and the next tick retries. A moved checkout publishes on the next run.
        if (!checkout.ok) { console.error(`checkout: ${checkout.reason}`); return; }
        if (checkout.moved) { console.error("site: checkout updated, publishes on the next run"); return; }
        const sha = mainSha();
        const handledSha = existsSync(shaFile) ? readFileSync(shaFile, "utf8") : "";
        console.error(`site: ${watchTick({ sha, handledSha, pending: readPublication(dir).pending, queueEnabled: Boolean(readConfig(dir).issueQueue), publish: () => publishNow({ sha }) })}`);
      } catch (e) { console.error(`watch: ${e.message}`); }
    };
    tick();
    if (!o.once) setInterval(tick, 5 * 60_000);
  } else if (cmd === "watch-install" || cmd === "watch-uninstall") {
    // One-time dev-only launchd agent on the publisher checkout; no logs, no daemon, no new service.
    if (process.platform !== "darwin") throw new Error("the progress watcher installs through launchd on macOS");
    if (!isPublisherCheckout(ROOT)) throw new Error("manage the watcher from the publisher checkout");
    const plist = join(homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
    const domain = `gui/${process.getuid()}`;
    try { execFileSync("launchctl", ["bootout", `${domain}/${LAUNCHD_LABEL}`], { stdio: "ignore" }); } catch {}
    if (cmd === "watch-uninstall") { if (existsSync(plist)) unlinkSync(plist); return; }
    mkdirSync(dirname(plist), { recursive: true });
    writeFileSync(plist, launchdPlist({ node: process.execPath, script: join(ROOT, "tools", "agents", "progress.mjs"), root: ROOT }));
    execFileSync("launchctl", ["bootstrap", domain, plist], { stdio: "ignore" });
    console.error(`watcher installed: ${plist}`);
  } else if (cmd === "models") {
    // Spend per model on queue tasks, in API-price equivalent dollars.
    const tasks = loadMainTasks();
    const perTask = collect({ tasks, config: readConfig() }).perTask ?? {};
    console.log(JSON.stringify(summarizeModels(tasks, perTask), null, 2));
  } else if (cmd === "plan-evidence") {
    // R103 acceptance: plan author/model, executor models, spend vs median per task.
    const ids = String(o.task ?? "").split(",").map(Number).filter(Number.isFinite);
    if (!ids.length) { console.error("usage: progress.mjs plan-evidence --task N[,M] [--no-collect]"); process.exit(2); }
    const tasks = loadTasks();
    const state = o["no-collect"] ? readUsageState() : await collectWithQuotaReads({ tasks, config: readConfig() });
    const results = planEvidence(tasks, state, ids, { planExists: (p) => existsSync(join(ROOT, p)) });
    console.log(renderPlanEvidence(results));
    if (!results.every((r) => r.ok)) process.exitCode = 1;
  } else if (cmd === "cost") {
    // Coordination/development ratio; --create writes a "saving" task when a limit is breached.
    const tasks = loadTasks();
    const state = o["no-collect"] ? readUsageState() : await collectWithQuotaReads({ tasks, config: readConfig() });
    const { ratio, flags } = costFlags(tasks, state);
    console.log([ratio.line, ...flags.slice(1)].join("\n"));
    const task = o.create ? proposeSavingTask(tasks, state) : null;
    if (task) {
      writeFileSync(join(ROOT, "tasks", task.file), task.text);
      console.log(`created tasks/${task.file}`);
    }
  } else if (cmd === "context") {
    // Coordinator thread context limit (R103): exit 1 when a thread must be recreated.
    const { coordinatorContext } = await import("./coordinator-context.mjs");
    const r = coordinatorContext({ projectsDir: join(process.env.HOME ?? "", ".claude", "projects"), limit: o.limit ? Number(o.limit) : undefined });
    console.log(r.line);
    if (r.over.length) process.exitCode = 1;
  } else if (cmd === "health") {
    const tasks = loadMainTasks();
    const { perTask } = o["no-collect"] ? (readUsageState() ?? {}) : collect({ tasks, config: readConfig() });
    const activity = activityMap(tasks, { fileCommits: taskFileCommits(tasks), merges: mergedPullRequests() });
    const h = summarizeHealth({ tasks, perTask, activity });
    console.log(h.lines.length ? h.lines.join("\n") : "Бюджет и застревание: все задачи в норме.");
    for (const st of h.stages) console.log(`Этап ${st.stage}: ${st.spent} п.п. из ${st.estimate} (${st.ratio ?? "—"}×)`);
  } else if (cmd === "budget") {
    const tasks = loadMainTasks();
    const { perTask } = collect({ tasks, config: readConfig() });
    console.log(JSON.stringify(summarizeBudget(tasks, perTask), null, 2));
  } else if (cmd === "usage") {
    const s = summarizeUsage(loadMainTasks(), loadUsage());
    console.log(JSON.stringify({ latest: s.latest, perTask: Object.fromEntries(s.perTask), flags: s.flags }, null, 2));
  } else {
    console.log("usage: progress.mjs digest [--out f.html] [--deploys d.json] [--no-collect] [--no-snapshot] [--publish] | site [--snapshot] [--no-deploy] | collect | roadmap [--check] [--print] | log --task N --provider claude|codex --weekly P [--role plan|impl|review|fix] | snapshot --provider P --weekly-used P | usage | models | budget | health [--no-collect] | cost [--create] [--no-collect] | plan-evidence --task N[,M] [--no-collect] | context [--limit tokens] | publish [--force] [--no-deploy] | watch [--once] [--no-deploy] | watch-install | watch-uninstall");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
