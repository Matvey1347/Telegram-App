import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

/** A failed fetch is "gone" only when origin answers and does not list the ref; anything else is an error. */
function fetchRemoteRef(cwd, source, destination) {
  if (git(cwd, ["fetch", "origin", `+${source}:${destination}`], { allowFail: true }).ok) return true;
  const listing = git(cwd, ["ls-remote", "--exit-code", "origin", source], { allowFail: true });
  if (listing.code === 2) return false;
  throw new Error(listing.ok ? "ветка есть на origin, но git fetch не удался" : "origin недоступен (сеть?), состояние превью не менялось");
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

const isAncestor = (cwd, ref, commit) => git(cwd, ["merge-base", "--is-ancestor", ref, commit], { allowFail: true }).ok;
const changedFiles = (cwd, from, to) => git(cwd, ["diff", "--name-only", from, to]).out.split("\n").filter(Boolean);

/** Merges `ref` on top of `base` in the object database only: no worktree, index or branch is touched. */
function planMerge(cwd, base, ref, label) {
  if (isAncestor(cwd, ref, base)) return { status: "up-to-date", commit: base };
  const merged = git(cwd, ["merge-tree", "--write-tree", "-z", "--name-only", "--no-messages", base, ref], { allowFail: true });
  const [tree, ...conflicts] = merged.out.split("\0").filter(Boolean);
  if (!merged.ok) return { status: "conflict", commit: base, conflicts };
  const identity = ["-c", "user.name=local-preview", "-c", "user.email=local-preview@localhost"];
  return { status: "merged", commit: git(cwd, [...identity, "commit-tree", tree, "-p", base, "-p", ref, "-m", `local-preview: ${label}`]).out };
}

/** Untracked files, ignored ones included, on the paths `commit` adds: git silently overwrites the ignored ones. */
function localFilesInTheWay(cwd, before, commit) {
  const added = git(cwd, ["diff", "--name-only", "-z", "--no-renames", "--diff-filter=A", before, commit]).out.split("\0").filter(Boolean);
  const present = new Set();
  for (const file of added) {
    const parts = file.split("/");
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const path = parts.slice(0, depth).join("/");
      const stat = lstatSync(join(cwd, path), { throwIfNoEntry: false });
      if (!stat) break;
      if (stat.isDirectory() && depth < parts.length) continue;
      present.add(path);
      break;
    }
  }
  if (!present.size) return [];
  return git(cwd, ["--literal-pathspecs", "ls-files", "--others", "-z", "--", ...present]).out.split("\0").filter(Boolean);
}

/**
 * Moves the preview worktree to a finished commit in one step; the hot-reload
 * stack never sees conflict markers or a half-built preview. `--keep` refuses
 * to overwrite a file with uncommitted edits and leaves the others alone.
 */
function switchTo(cwd, before, commit) {
  const local = localFilesInTheWay(cwd, before, commit);
  if (local.length) throw new Error(`Обновление перезаписало бы локальные файлы worktree превью, ничего не тронуто. Перенеси их и повтори: ${local.slice(0, 5).join(", ")}`);
  // A touched but unchanged file must not look edited.
  git(cwd, ["update-index", "-q", "--refresh"], { allowFail: true });
  git(cwd, ["reset", "--keep", commit]);
}

/** Merges `ref` into the preview; on a conflict the preview is not touched and the files are reported. */
export function mergeRef(cwd, ref, label) {
  const before = git(cwd, ["rev-parse", "HEAD"]).out;
  const { status, commit, conflicts } = planMerge(cwd, before, ref, label);
  if (status === "conflict") return { status, files: [], conflicts };
  if (status === "merged") switchTo(cwd, before, commit);
  return { status, files: changedFiles(cwd, before, commit) };
}

export function readState(file) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    return { refs: Array.isArray(state.refs) ? state.refs : [], ...(state.pending ? { pending: state.pending } : {}), ...(state.held ? { held: state.held } : {}) };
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

/** Tips merged under this label into `head` since main, newest first. */
function mergedTips(cwd, head, target) {
  return git(cwd, ["log", "--first-parent", "--merges", "--format=%P%x09%s", `${MAIN}..${head}`]).out.split("\n")
    .map((line) => line.split("\t"))
    .filter(([, subject]) => subject === `local-preview: ${targetLabel(target)}`)
    .map(([parents]) => parents.split(" ")[1]);
}

/** The preview holds a version of the branch that was since rewritten (rebase, amend): it can conflict with itself forever. */
function holdsRewrittenVersion(cwd, head, { target, ref }) {
  const [oldTip] = mergedTips(cwd, head, target);
  return Boolean(oldTip) && !isAncestor(cwd, oldTip, ref);
}

/**
 * Some version of the branch is visible in `head`. A tracked branch without a
 * conflict marker always is: it is listed only after a merge, and a rebuild
 * never drops it. The marker remembers it; for markers written before `onStand`
 * existed, look for the branch's own merge or commits that main does not have.
 */
function isInPreview(cwd, head, { target, ref }) {
  if (!target.conflict || target.conflict.onStand || mergedTips(cwd, head, target).length > 0) return true;
  const shared = ref && git(cwd, ["merge-base", ref, head], { allowFail: true }).out;
  return Boolean(shared) && !isAncestor(cwd, shared, MAIN);
}

/** What a branch lost by a rebuild has to be reconciled with: origin/main first, else the branches merged before it. */
function blockedBy(cwd, entry, entries) {
  const label = targetLabel(entry.target);
  if (!entry.result) return { label, with: [], files: [] };
  const conflictsWith = (ref) => planMerge(cwd, ref, entry.ref, label).status === "conflict";
  const others = () => entries.slice(0, entries.indexOf(entry))
    .filter((other) => other.result && other.result.status !== "conflict" && conflictsWith(other.ref))
    .map((other) => targetLabel(other.target));
  return { label, with: conflictsWith(MAIN) ? ["origin/main"] : others(), files: entry.result.conflicts };
}

/** Loud lines about a preview kept on its previous commit because a rebuild would drop branches from it. */
export function heldLines({ held }) {
  if (!held) return [];
  return [
    `!!! ПРЕВЬЮ ОСТАВЛЕНО ПРЕЖНИМ с ${held.since}: новый main НЕ подтянут, иначе со стенда пропали бы ветки: ${held.blocked.map((entry) => entry.label).join(", ")}`,
    ...held.blocked.map((entry) => entry.files.length || entry.with.length
      ? `!!!   ${entry.label}: конфликт с ${entry.with.join(", ") || "сочетанием origin/main и других веток превью"} (${entry.files.join(", ") || "файлы не определены"})`
      : `!!!   ${entry.label}: ветку не удалось получить с origin`),
    "!!! Сведи названные ветки (влей в ветку то, с чем она конфликтует, и разреши конфликт). После этого превью обновится само",
  ];
}

/**
 * The target with its conflict marker set (the time of the first conflict is
 * kept) or cleared. `onStand`: an older version was visible when the conflict
 * began, and stays so, because a rebuild that would drop it is discarded.
 */
export function markConflict({ conflict: previous, ...target }, files, now = new Date(), removed = false) {
  if (!files) return target;
  const onStand = !removed && (!previous || previous.onStand);
  return { ...target, conflict: { files, since: previous?.since ?? now.toISOString(), ...(onStand ? { onStand } : {}) } };
}

/**
 * Catches the preview up: origin/main first, then the tip of every tracked
 * branch. Only branches that are gone or already in main leave the list. One
 * that no longer merges cleanly stays with a conflict marker and is retried by
 * every refresh. An unreachable origin keeps everything as it is. The preview
 * is rebuilt from origin/main plus the tracked branches when main cannot be
 * merged on top of what it holds (typically a squash-merged branch whose later
 * changes differ) or when it holds a rewritten version of a conflicting branch.
 * A branch conflicting with main is removed from the stand and retried. Other
 * losses still hold the previous preview until they can be reconciled.
 * Everything is built aside; the worktree only ever moves to the final result.
 */
export function refreshPreview(cwd, { held, ...state }, { now = new Date() } = {}) {
  git(cwd, ["fetch", "origin", "main"]);
  const notes = [];
  const before = git(cwd, ["rev-parse", "HEAD"]).out;
  const main = git(cwd, ["rev-parse", MAIN]).out;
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
  const mergeTracked = (base) => {
    let head = base;
    const entries = tracked.map((entry) => {
      const result = entry.ref && planMerge(cwd, head, entry.ref, targetLabel(entry.target));
      if (result) head = result.commit;
      return { ...entry, result };
    });
    return { head, entries };
  };
  const onTop = planMerge(cwd, before, MAIN, "origin/main");
  let rebuilt = onTop.status === "conflict" ? "старые слияния конфликтовали с main" : null;
  let plan = mergeTracked(rebuilt ? main : onTop.commit);
  if (!rebuilt && tracked.every((entry) => entry.ref) &&
    plan.entries.some((entry) => entry.result.status === "conflict" && holdsRewrittenVersion(cwd, plan.head, entry))) {
    rebuilt = "в превью была старая версия переписанной ветки";
    plan = mergeTracked(main);
  }
  const lost = rebuilt
    ? plan.entries.filter((entry) => (!entry.result || entry.result.status === "conflict") && isInPreview(cwd, before, entry) &&
      (!entry.result || !blockedBy(cwd, entry, plan.entries).with.includes("origin/main")))
    : [];
  if (lost.length) {
    const blocked = lost.map((entry) => blockedBy(cwd, entry, plan.entries));
    const next = { ...state, refs: tracked.map(({ target }) => target), held: { since: held?.since ?? now.toISOString(), blocked } };
    // Reported once per conflict: the same branches against the same counterparts stay silent.
    const key = (value) => JSON.stringify(value?.blocked.map((entry) => [entry.label, entry.with]));
    if (key(held) !== key(next.held)) notes.push(...heldLines(next));
    return { state: next, files: [], notes };
  }
  switchTo(cwd, before, plan.head);
  if (rebuilt) notes.push(`превью пересобрано с нуля из origin/main (${rebuilt})`);
  if (held) notes.push("превью снова обновляется с origin/main");
  const refs = plan.entries.map(({ target, result }) => {
    if (!result) return target;
    if (result.status === "conflict") {
      if (!target.conflict) notes.push(`${targetLabel(target)}: конфликт (${result.conflicts.join(", ")}), ${rebuilt ? "снята со стенда, " : ""}осталась в списке и повторится при каждом обновлении`);
      return markConflict(target, result.conflicts, now, Boolean(rebuilt));
    }
    if (target.conflict) notes.push(`${targetLabel(target)}: конфликт ушёл, ветка снова в превью`);
    return markConflict(target, null);
  });
  return { state: { ...state, refs }, files: changedFiles(cwd, before, plan.head), notes };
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
