import { lstatSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PREVIEW_BRANCH, classifyChanges, git, targetLabel } from "./dev-ai-posting-preview-git.mjs";

// What the local preview does around a merge: follow-up steps a hot reload
// cannot do, the conflict banner and the explicit web cache cleanup (task 9819).

/**
 * Runs the follow-up steps of a merge. They are recorded as pending in the
 * state before they run and struck off one by one, so a failure is retried by
 * the next preview command instead of being forgotten because the merge itself
 * is already in place. Returns the check of the new API build when there is one,
 * to be awaited after the preview lock is released: once the API is restarted a
 * failed build is reported, not answered by more restarts.
 */
export async function settle(state, files, { save, install, buildShared, restartApi, restart }) {
  const changes = classifyChanges(files);
  const pending = {
    install: Boolean(state.pending?.install || changes.install),
    shared: Boolean(state.pending?.shared || changes.shared),
    api: Boolean(state.pending?.api || state.pending?.shared || changes.shared),
    restart: Boolean(state.pending?.restart || changes.install || changes.prisma),
  };
  if (!Object.values(pending).some(Boolean)) return undefined;
  state.pending = pending;
  save(state);
  const done = (step) => {
    pending[step] = false;
    save(state);
  };
  if (pending.install) {
    await install();
    done("install");
  }
  if (pending.shared) {
    await buildShared();
    done("shared");
  }
  let confirmBuild;
  if (pending.restart) confirmBuild = await restart();
  else if (pending.api) confirmBuild = await restartApi();
  delete state.pending;
  save(state);
  return confirmBuild;
}

/** Loud lines about tracked branches whose latest version is NOT in the preview; empty when there are none. */
export function conflictLines(state) {
  const conflicting = state.refs.filter((target) => target.conflict);
  if (!conflicting.length) return [];
  return [
    `!!! КОНФЛИКТ, НЕ ВЛИТО веток: ${conflicting.length}. Их свежей версии на стенде НЕТ:`,
    ...conflicting.map((target) => `!!!   ${targetLabel(target)}: с ${target.conflict.since ?? "?"}, ${target.conflict.unavailable ? "ветку не удалось получить; " : ""}файлы: ${target.conflict.files?.join(", ") || "не определены"}`),
    "!!! Влей в ветку свежий origin/main и разреши конфликт (или договорись с веткой, которая меняет те же файлы). Повтор идёт при каждом обновлении, ветка вернётся сама",
  ];
}

/** The real path of the preview worktree in `home`; throws when it is a link, another repository copy or another branch. */
export function assertPreviewWorktree(home) {
  const root = join(realpathSync(home), "worktree");
  const isOwn = lstatSync(root, { throwIfNoEntry: false })?.isDirectory() &&
    git(root, ["rev-parse", "--show-toplevel"], { allowFail: true }).out === root &&
    git(root, ["symbolic-ref", "--short", "HEAD"], { allowFail: true }).out === PREVIEW_BRANCH;
  if (!isOwn) throw new Error(`${root} не worktree превью (ссылка, другая копия или не ветка ${PREVIEW_BRANCH}), ничего не остановлено и не удалено`);
  return root;
}

/** apps/web/.next of the preview, or null when absent. Every part must be a real folder: a link leads into another copy. */
export function previewWebCache(home) {
  let path = assertPreviewWorktree(home);
  for (const part of ["apps", "web", ".next"]) {
    path = join(path, part);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isDirectory()) throw new Error(`${path} не обычная папка (ссылка?), ничего не удалено`);
  }
  return path;
}

/**
 * Deletes only apps/web/.next of the preview worktree. `inUse` must turn false
 * first: deleting the cache under a running Next breaks Turbopack.
 */
export async function removeWebCache(home, { inUse, timeoutMs = 15_000, intervalMs = 250 }) {
  const deadline = Date.now() + timeoutMs;
  while (inUse()) {
    if (Date.now() >= deadline) throw new Error("apps/web/.next превью ещё держит запущенный Next, кэш не удалён. Останови этот процесс и повтори --clean-web");
    await delay(intervalMs);
  }
  // Checked after the wait, right before the deletion.
  const cache = previewWebCache(home);
  if (!cache) return false;
  rmSync(cache, { recursive: true, force: true });
  return true;
}
