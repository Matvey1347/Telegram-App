// Development-only: keeps one JSON snapshot of progress and spend per digest
// run on the owner's Mac and builds the static history site from them.
// The site is deployed to its own Vercel project (nexeloq-progress) with
// Vercel Authentication; nothing here touches the Nexeloq or Groshly apps.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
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
export const SITE_URL = process.env.NEXELOQ_PROGRESS_URL ?? "https://nexeloq-progress.vercel.app";
export const VERCEL_PROJECT = { projectId: "prj_w0OQHEbahm2QI8AMZcuynMPRzKBf", orgId: "team_gnrrdbvyVujE901Vd7kkETTI" };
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

export function buildSnapshot({ tasks, state, deploys, plan, merges = [], fileCommits = {}, mainCommit, now = new Date() }) {
  return {
    at: now.toISOString(),
    mainCommit,
    tasks: tasks.map(({ id, title, project, stage, status, origin = "owner", links, estimate, depends, body }) => ({ id, title, project, stage, status, origin, links, estimate, depends, body })),
    accounts: displayAccounts(state?.accounts),
    spend: { perTask: state?.perTask ?? {}, coordination: state?.coordination ?? null, otherProjects: state?.otherProjects ?? null, optimizer: state?.optimizer ?? null, t3: state?.t3Spend ?? null },
    budget: summarizeBudget(tasks, state?.perTask ?? {}),
    health: summarizeHealth({ tasks, perTask: state?.perTask ?? {}, activity: activityMap(tasks, { fileCommits, merges }), now }),
    deploys: deploys ?? null,
    merges,
    plan: [...(state ? [...costFlags(tasks, state).flags, ...costActions(tasks, state)] : []), ...(plan ?? [])],
  };
}

export function saveSnapshot(snap, dir = SNAP_DIR) {
  mkdirSync(dir, { recursive: true });
  const name = `${snap.at.replaceAll(":", "-")}.json`;
  const temp = join(dir, `${name}.${process.pid}.tmp`);
  writeFileSync(temp, `${JSON.stringify(snap)}\n`, { mode: 0o600 });
  renameSync(temp, join(dir, name));
  return name;
}

const summary = (s) => {
  const usd = Object.values(s.spend?.perTask ?? {}).reduce((sum, r) => sum + (r.usd ?? 0), 0);
  const count = (st) => s.tasks.filter((t) => t.status === st).length;
  return { done: count("done"), accepting: count("accepting"), in_progress: count("in_progress"), queued: count("queued"), total: s.tasks.length, usd: Math.round(usd) };
};

// Static site: index.html + brand icons + data/index.json + one file per snapshot.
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
  writeFileSync(join(data, "index.json"), JSON.stringify(index));
  copyFileSync(join(HERE, "progress-site", "index.html"), join(out, "index.html"));
  writeFileSync(join(out, "vercel.json"), JSON.stringify({ cleanUrls: true, headers: [{ source: "/(.*)", headers: [{ key: "X-Robots-Tag", value: "noindex" }] }] }));
  // Links the folder to the protected Vercel project (Vercel Authentication on all deployments).
  mkdirSync(join(out, ".vercel"), { recursive: true });
  writeFileSync(join(out, ".vercel", "project.json"), JSON.stringify(VERCEL_PROJECT));
  mkdirSync(join(out, "brand"), { recursive: true });
  copyFileSync(join(ROOT, "apps", "web", "public", "brand", "nexeloq-pwa-192.png"), join(out, "brand", "nexeloq.png"));
  copyFileSync(join(ROOT, "apps", "web", "public", "brand", "groshly-icon.png"), join(out, "brand", "groshly.png"));
  copyFileSync(join(HERE, "progress-site", "manifest.webmanifest"), join(out, "manifest.webmanifest"));
  for (const asset of ["claude.svg", "codex.svg", "progress-64.png", "progress-180.png", "progress-192.png", "progress-512.png"]) {
    copyFileSync(join(HERE, "progress-site", "brand", asset), join(out, "brand", asset));
  }
  return { out, snapshots: files.length, latest: index.at(-1) };
}

// Uses the Vercel CLI login already on this Mac; the token never leaves it.
export function deploySite(out = SITE_DIR) {
  const args = ["--yes", "vercel@latest", "deploy", out, "--prod", "--yes"];
  if (process.env.NEXELOQ_VERCEL_SCOPE) args.push("--scope", process.env.NEXELOQ_VERCEL_SCOPE);
  const out_ = execFileSync("npx", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return out_.match(/https:\/\/[^\s"]+\.vercel\.app/)?.[0] ?? "ok";
}
