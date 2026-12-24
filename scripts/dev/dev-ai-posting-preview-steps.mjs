import { lstatSync, realpathSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { classifyChanges, targetLabel } from "./dev-ai-posting-preview-git.mjs";

// What the local preview does around a merge: follow-up steps a hot reload
// cannot do, the conflict banner and the explicit web cache cleanup (task 9819).

/**
 * Runs the follow-up steps of a merge. They are recorded as pending in the
 * state before they run, so a failure is retried by the next preview command
 * instead of being forgotten because the merge itself is already in place.
 */
export async function settle(state, files, { save, install, buildShared, reloadApi, restart }) {
  const changes = classifyChanges(files);
  const pending = {
    install: Boolean(state.pending?.install || changes.install),
    shared: Boolean(state.pending?.shared || changes.shared),
    restart: Boolean(state.pending?.restart || changes.install || changes.prisma),
  };
  if (!pending.install && !pending.shared && !pending.restart) return;
  state.pending = pending;
  save(state);
  if (pending.install) await install();
  if (pending.shared) await buildShared();
  if (pending.restart) await restart();
  else if (pending.shared) await reloadApi();
  delete state.pending;
  save(state);
}

/**
 * The API bundle keeps packages/shared external, so its watcher does not see a
 * new dist and the process holds the old one in memory. A new mtime of the
 * entry file makes the watcher restart the process; git sees no change.
 */
export function touchApiEntry(worktree) {
  const now = new Date();
  utimesSync(join(worktree, "apps/api/src/main.ts"), now, now);
}

/** Loud lines about tracked branches whose latest version is NOT in the preview; empty when there are none. */
export function conflictLines(state) {
  const conflicting = state.refs.filter((target) => target.conflict);
  if (!conflicting.length) return [];
  return [
    `!!! КОНФЛИКТ, НЕ ВЛИТО веток: ${conflicting.length}. Их свежей версии на стенде НЕТ:`,
    ...conflicting.map((target) => `!!!   ${targetLabel(target)}: с ${target.conflict.since ?? "?"}, файлы: ${target.conflict.files?.join(", ") || "не определены"}`),
    "!!! Влей в ветку свежий origin/main и разреши конфликт (или договорись с веткой, которая меняет те же файлы). Повтор идёт при каждом обновлении, ветка вернётся сама",
  ];
}

/**
 * Deletes only apps/web/.next of the preview worktree. `inUse` must turn false
 * first: deleting the cache under a running Next breaks Turbopack.
 */
export async function removeWebCache(worktree, { inUse, timeoutMs = 15_000, intervalMs = 250 }) {
  const cache = join(realpathSync(worktree), "apps", "web", ".next");
  const deadline = Date.now() + timeoutMs;
  while (inUse()) {
    if (Date.now() >= deadline) throw new Error(`${cache} ещё держит запущенный Next, кэш не удалён. Останови этот процесс и повтори --clean-web`);
    await delay(intervalMs);
  }
  const stat = lstatSync(cache, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory()) throw new Error(`${cache} не обычная папка, ничего не удалено`);
  rmSync(cache, { recursive: true, force: true });
  return true;
}
