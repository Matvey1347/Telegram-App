import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Git side of the local preview (task 180): a persistent `local-preview`
// worktree into which agents' branches are merged so the owner sees them on
// localhost while CI, review and the merge to main run in parallel. Only the
// preview worktree is ever modified; other worktrees are read through refs.
export const PREVIEW_BRANCH = "local-preview";
const BRANCH_NAME = /^(?!-)[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/u;

/** `123`, `#123`, a pull-request URL or a branch name. */
export function parseTarget(raw) {
  const value = String(raw ?? "").trim();
  const pr = /^#?(\d+)$/u.exec(value) ?? /\/pull\/(\d+)(?:[/?#].*)?$/u.exec(value);
  if (pr) return { kind: "pr", number: Number(pr[1]) };
  if (!BRANCH_NAME.test(value) || value.includes("..")) throw new Error(`Не похоже на ветку или номер PR: "${value}"`);
  if (value === "main" || value === PREVIEW_BRANCH) throw new Error(`"${value}" вливать в превью не нужно: main подтягивается сам (--refresh), сброс: --reset`);
  return { kind: "branch", name: value };
}

export const targetKey = (target) => (target.kind === "pr" ? `pr-${target.number}` : `branch-${target.name}`);
export const targetLabel = (target) => (target.kind === "pr" ? `PR #${target.number}` : target.name);

/** What a merge changed that a hot reload cannot pick up on its own. */
export function classifyChanges(files) {
  return {
    install: files.some((file) => /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/u.test(file)),
    prisma: files.some((file) => file.startsWith("apps/api/prisma/")),
    // API and web run packages/shared/dist, which is not in git.
    shared: files.some((file) => /^packages\/shared\/(src\/|package\.json$|tsconfig[^/]*\.json$)/u.test(file)),
  };
}

export function git(cwd, args, { allowFail = false } = {}) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  const out = (result.stdout ?? "").trim();
  if (result.status !== 0 && !allowFail) {
    throw new Error(`git ${args[0]} не удался: ${`${result.stderr ?? ""}${out}`.trim().split("\n").slice(-3).join(" ")}`);
  }
  return { ok: result.status === 0, out, code: result.status };
}

/** A failed fetch is "gone" only when origin answers and does not list the ref; no answer is an error. */
function fetchRemoteRef(cwd, source, destination) {
  if (git(cwd, ["fetch", "origin", `+${source}:${destination}`], { allowFail: true }).ok) return true;
  const listing = git(cwd, ["ls-remote", "--exit-code", "origin", source], { allowFail: true });
  if (!listing.ok && listing.code !== 2) throw new Error("origin недоступен (сеть?), состояние превью не менялось");
  return false;
}

/** Fetches the target and returns the ref to merge, or null when it does not exist. */
export function fetchTarget(cwd, target) {
  if (target.kind === "pr") {
    const ref = `refs/preview/pr-${target.number}`;
    return fetchRemoteRef(cwd, `refs/pull/${target.number}/head`, ref) ? ref : null;
  }
  const remote = `refs/remotes/origin/${target.name}`;
  const local = `refs/heads/${target.name}`;
  const hasRemote = fetchRemoteRef(cwd, `refs/heads/${target.name}`, remote);
  const hasLocal = git(cwd, ["rev-parse", "--verify", "--quiet", local], { allowFail: true }).ok;
  if (hasRemote && hasLocal) {
    // Unpushed commits of the agent win; otherwise the pushed state.
    return git(cwd, ["merge-base", "--is-ancestor", remote, local], { allowFail: true }).ok ? local : remote;
  }
  return hasRemote ? remote : hasLocal ? local : null;
}

export function ensureClean(cwd) {
  const dirty = git(cwd, ["status", "--porcelain"]).out;
  if (dirty) throw new Error(`В worktree превью есть незакоммиченные изменения, ничего не тронуто:\n${dirty.split("\n").slice(0, 5).join("\n")}`);
}

/** Merges `ref` into the preview; a conflict is rolled back and reported, never left half-applied. */
export function mergeRef(cwd, ref, label) {
  if (git(cwd, ["merge-base", "--is-ancestor", ref, "HEAD"], { allowFail: true }).ok) return { status: "up-to-date", files: [] };
  const before = git(cwd, ["rev-parse", "HEAD"]).out;
  const merged = git(
    cwd,
    ["-c", "user.name=local-preview", "-c", "user.email=local-preview@localhost", "merge", "--no-ff", "--no-edit", "--no-verify", "-m", `local-preview: ${label}`, ref],
    { allowFail: true },
  );
  if (!merged.ok) {
    const conflicts = git(cwd, ["diff", "--name-only", "--diff-filter=U"], { allowFail: true }).out.split("\n").filter(Boolean);
    git(cwd, ["merge", "--abort"], { allowFail: true });
    git(cwd, ["reset", "--hard", before], { allowFail: true });
    return { status: "conflict", files: [], conflicts };
  }
  return { status: "merged", files: git(cwd, ["diff", "--name-only", before, "HEAD"]).out.split("\n").filter(Boolean) };
}

export function readState(file) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    return { refs: Array.isArray(state.refs) ? state.refs : [], ...(state.pending ? { pending: state.pending } : {}) };
  } catch {
    return { refs: [] };
  }
}

export function writeState(file, state) {
  writeFileSync(file, JSON.stringify(state, null, 2));
}

const MAIN = "refs/remotes/origin/main";

/** Merged by ancestry, adding nothing on top of main (squash), or a PR main names as merged (its ref never disappears). */
function alreadyInMain(cwd, target, ref) {
  if (git(cwd, ["merge-base", "--is-ancestor", ref, MAIN], { allowFail: true }).ok) return true;
  const merged = git(cwd, ["merge-tree", "--write-tree", MAIN, ref], { allowFail: true });
  if (merged.ok && merged.out === git(cwd, ["rev-parse", `${MAIN}^{tree}`]).out) return true;
  if (target.kind !== "pr") return false;
  const subject = new RegExp(`^Merge pull request #${target.number} |\\(#${target.number}\\)$`, "u");
  return git(cwd, ["log", "--first-parent", "--format=%s", `${ref}..${MAIN}`]).out.split("\n").some((line) => subject.test(line));
}

/** The preview holds a version of the branch that was since rewritten (rebase, amend): it can conflict with itself forever. */
function holdsRewrittenVersion(cwd, { target, ref }) {
  const merges = git(cwd, ["log", "--first-parent", "--merges", "--format=%P%x09%s", `${MAIN}..HEAD`]).out.split("\n");
  const last = merges.find((line) => line.split("\t")[1] === `local-preview: ${targetLabel(target)}`);
  const oldTip = last?.split("\t")[0].split(" ")[1];
  return Boolean(oldTip) && !git(cwd, ["merge-base", "--is-ancestor", oldTip, ref], { allowFail: true }).ok;
}

/** The target with its conflict marker set (the time of the first conflict is kept) or cleared. */
export function markConflict({ conflict: previous, ...target }, files, now = new Date()) {
  return files ? { ...target, conflict: { files, since: previous?.since ?? now.toISOString() } } : target;
}

/**
 * Catches the preview up: origin/main first, then the tip of every tracked
 * branch. Only branches that are gone or already in main leave the list. One
 * that no longer merges cleanly stays with a conflict marker and is retried by
 * every refresh. An unreachable origin keeps everything as it is. The preview
 * is rebuilt from origin/main plus the tracked branches when main cannot be
 * merged on top of what it holds (typically a squash-merged branch whose later
 * changes differ) or when it holds a rewritten version of a conflicting branch.
 */
export function refreshPreview(cwd, state, { now = new Date() } = {}) {
  git(cwd, ["fetch", "origin", "main"]);
  const notes = [];
  const before = git(cwd, ["rev-parse", "HEAD"]).out;
  const rebuild = (reason) => {
    git(cwd, ["reset", "--hard", MAIN]);
    notes.push(`превью пересобрано с нуля из origin/main (${reason})`);
  };
  const mainConflicts = mergeRef(cwd, MAIN, "origin/main").status === "conflict";
  if (mainConflicts) rebuild("старые слияния конфликтовали с main");
  const tracked = [];
  for (const target of state.refs) {
    let ref;
    try {
      ref = fetchTarget(cwd, target);
    } catch (error) {
      notes.push(`${targetLabel(target)}: ${error.message}; ветка оставлена в списке`);
      tracked.push({ target, ref: null });
      continue;
    }
    if (!ref) notes.push(`${targetLabel(target)}: ветки больше нет (влита в main?), убрана из превью`);
    else if (alreadyInMain(cwd, target, ref)) notes.push(`${targetLabel(target)}: уже в main, убрана из списка превью`);
    else tracked.push({ target, ref });
  }
  const mergeTracked = () => tracked.map((entry) => ({ ...entry, result: entry.ref && mergeRef(cwd, entry.ref, targetLabel(entry.target)) }));
  let merged = mergeTracked();
  const rewritten = merged.some((entry) => entry.result?.status === "conflict" && holdsRewrittenVersion(cwd, entry));
  if (rewritten && !mainConflicts && tracked.every((entry) => entry.ref)) {
    rebuild("в превью была старая версия переписанной ветки");
    merged = mergeTracked();
  }
  const refs = merged.map(({ target, result }) => {
    if (!result) return target;
    if (result.status === "conflict") {
      if (!target.conflict) notes.push(`${targetLabel(target)}: конфликт (${result.conflicts.join(", ")}), осталась в списке и повторится при каждом обновлении`);
      return markConflict(target, result.conflicts, now);
    }
    if (target.conflict) notes.push(`${targetLabel(target)}: конфликт ушёл, ветка снова в превью`);
    return markConflict(target, null);
  });
  const files = git(cwd, ["diff", "--name-only", before, "HEAD"]).out.split("\n").filter(Boolean);
  return { state: { ...state, refs }, files, notes };
}

/** Serializes preview commands (an agent's merge and the launcher's periodic refresh). */
export async function withLock(lockDir, task, { timeoutMs = 120_000, staleMs = 10 * 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  mkdirSync(dirname(lockDir), { recursive: true });
  for (;;) {
    try {
      mkdirSync(lockDir);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(lockDir).mtimeMs > staleMs) rmSync(lockDir, { recursive: true, force: true });
      } catch {
        // The lock was released in the meantime.
      }
      if (Date.now() > deadline) throw new Error("Другая команда превью выполняется слишком долго");
      await delay(500);
    }
  }
  try {
    return await task();
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

export const worktreeExists = (dir) => existsSync(`${dir}/.git`);
