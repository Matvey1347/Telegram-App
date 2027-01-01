#!/usr/bin/env node
// Development-only, no model calls. Puts every open PR of an open Issue on localhost
// (the preview of dev-ai-posting-preview.mjs), so a change is visible before CI and review
// finish. The dispatcher starts it every 5 minutes as its own process. One pass adds at
// most one PR, and only while the Mac is not busy.
//   node tools/agents/auto-preview.mjs [--dry-run]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inQueue, prsOf, taskIdOf } from "./issue-queue.mjs";
import { levelOf, readSample } from "./load-guard.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const STATE_DIR = process.env.NEXELOQ_AGENT_STATE ?? join(homedir(), ".config", "nexeloq-agents");
const STATE = join(STATE_DIR, "auto-preview.json");

export const isMigration = (file) => /(^|\/)prisma\/migrations\//.test(file);

// The code repository is public and the stand runs with the local .env, so only a branch of
// the repository itself is taken: a fork (or a deleted one, null) may be anybody's code.
export const isOwn = (pr) => Boolean(pr.head.repo?.full_name) && pr.head.repo.full_name === pr.base.repo.full_name;

// `state.prs[n]` remembers what is known about one head of a PR: `migration`; `failedAt`,
// the preview commit it conflicted with; `told`, the files named in the Issue; `tried`.
// `add(n)` returns the conflicting files, or null when the PR is on the stand.
export async function autoPreview({ issues, pulls, refs, state, previewHead, files, add, comment, warn = console.error, now = Date.now() }) {
  const open = issues.filter((i) => inQueue(i) && i.state === "open");
  const own = pulls.filter(isOwn);
  const byNumber = new Map(own.map((p) => [p.number, p]));
  const before = state.prs ?? {};
  state.prs = {};
  state.migrations = [];
  const waiting = [];
  const prs = prsOf(open, own);
  // A PR shared by several Issues is one row, under the first of them.
  const issueOf = new Map();
  for (const issue of open) for (const { number } of prs.get(taskIdOf(issue)).open) if (!issueOf.has(number)) issueOf.set(number, issue.number);
  const rows = [...issueOf].map(([number, issue]) => ({ issue, pr: byNumber.get(number) }));
  // Kept before any request, so a failure in the middle loses nothing.
  for (const { pr } of rows) {
    const { sha, migration, failedAt, ...kept } = before[pr.number] ?? {};
    state.prs[pr.number] = sha === pr.head.sha ? { sha, migration, failedAt, ...kept } : { sha: pr.head.sha, ...kept };
  }
  // The Issue has one comment per PR; it is rewritten only when the files change.
  const tell = async (issue, n, conflicts) => {
    const memo = state.prs[n];
    const text = conflicts.join("\n");
    if ((memo.told ?? "") === text) return;
    await comment(issue, n, conflicts);
    memo.told = text;
  };
  for (const { issue, pr } of rows) {
    const memo = state.prs[pr.number];
    // Executors also add their work by branch name.
    const ref = refs.find((r) => (r.kind === "pr" ? r.number === pr.number : r.name === pr.head.ref));
    // One unreadable PR must not stop the others.
    try {
      // A tracked PR is retried by the preview itself at every refresh.
      if (ref) { if (!ref.conflict?.unavailable) await tell(issue, pr.number, ref.conflict?.files ?? []); continue; }
      memo.migration ??= (await files(pr.number)).some(isMigration);
    } catch (e) { warn(`preview: PR ${pr.number}: ${e.message}`); continue; }
    if (memo.migration) state.migrations.push({ issue, pr: pr.number });
    else if (memo.failedAt !== previewHead) waiting.push({ issue, pr, memo });
  }
  // Never tried first, then the longest ago: a failing PR cannot hold back the others.
  waiting.sort((a, b) => (a.memo.tried ?? 0) - (b.memo.tried ?? 0));
  for (const { issue, pr, memo } of waiting) {
    memo.tried = now;
    const conflicts = await add(pr.number);
    await tell(issue, pr.number, conflicts ?? []);
    if (!conflicts) return pr.number;
    memo.failedAt = previewHead;
  }
  return null;
}

export async function writeComment(gh, issue, pr, files) {
  const mark = `<!-- preview-conflict:${pr} -->`;
  const text = files.length
    ? `PR ${pr} не попал на localhost: конфликт в ${files.map((f) => `\`${f}\``).join(", ")}. Стенд не изменён. Влейте в ветку свежий main; если конфликт с другим PR на стенде, договоритесь с ним. Повтор пойдёт сам.`
    : `PR ${pr} на localhost, конфликт ушёл.`;
  const body = `${text}\n\n${mark}`;
  const old = (await gh.all(`/issues/${issue}/comments`)).find((c) => c.body?.includes(mark));
  if (!old) return files.length ? gh.call(`/issues/${issue}/comments`, { method: "POST", body: { body } }) : undefined;
  if (old.body !== body) await gh.call(`/issues/comments/${old.id}`, { method: "PATCH", body: { body } });
}

// The files of a refused merge from the preview command's stderr; null for any other failure.
export function conflictsOf(stderr) {
  const json = /^\[preview-conflicts\] (\[.*\])$/m.exec(String(stderr ?? ""))?.[1];
  const files = json && JSON.parse(json);
  return files?.length === 0 ? ["файлы не определены"] : files ?? null;
}

function addToPreview(n) {
  // Not through heavy.sh: a restarted stand would stay at its low priority for good.
  // The LaunchAgent's PATH has no pnpm, which lies next to node.
  const env = { ...process.env, PATH: [dirname(process.execPath), process.env.PATH].join(delimiter) };
  try {
    execFileSync(process.execPath, [join(ROOT, "scripts/dev/dev-ai-posting-preview.mjs"), String(n)], { cwd: ROOT, env, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
    return null;
  } catch (e) {
    const conflicts = conflictsOf(e.stderr);
    if (conflicts) return conflicts;
    throw new Error(`PR ${n}: ${String(e.stderr || e.message).trim().split("\n").at(-1).slice(0, 200)}`);
  }
}

async function pass({ dryRun }) {
  const { readConfig } = await import("./usage-collect.mjs");
  if (!readConfig().issueQueue) return;
  const { previewHome } = await import("../../scripts/dev/dev-ai-posting-config.mjs");
  const { git, readState, worktreeExists } = await import("../../scripts/dev/dev-ai-posting-preview-git.mjs");
  const stand = join(previewHome(), "worktree");
  if (!worktreeExists(stand)) return;
  const level = levelOf(readSample());
  if (level !== "ok" && !dryRun) return;
  const { client, queueIssues } = await import("./issues.mjs");
  const gh = client({ dryRun });
  const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
  const save = () => {
    if (dryRun) return;
    writeFileSync(`${STATE}.tmp`, JSON.stringify(state), { mode: 0o600 });
    renameSync(`${STATE}.tmp`, STATE);
  };
  try {
    const added = await autoPreview({
      issues: await queueIssues(gh), pulls: await gh.all("/pulls?state=open"), state,
      refs: readState(join(previewHome(), "state.json")).refs, previewHead: git(stand, ["rev-parse", "HEAD"]).out,
      files: async (n) => (await gh.all(`/pulls/${n}/files`)).map((f) => f.filename),
      add: dryRun ? () => null : addToPreview,
      comment: (issue, pr, conflicts) => writeComment(gh, issue, pr, conflicts),
    });
    if (dryRun) console.log(JSON.stringify({ level, next: added, ...state }));
    else if (added) console.log(JSON.stringify({ at: new Date().toISOString(), preview: added }));
  } finally { save(); }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const { withLock } = await import("./dispatch.mjs");
  mkdirSync(STATE_DIR, { recursive: true });
  try { await withLock(join(STATE_DIR, "auto-preview.lock"), () => pass({ dryRun: process.argv.includes("--dry-run") })); } catch (e) {
    console.error(`preview: ${e.message}`);
    process.exitCode = 1;
  }
}
