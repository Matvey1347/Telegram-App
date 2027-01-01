import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { apiBuildStatusFile, assertLocalMachine, previewHome, resolveAiPostingPorts, scheduledSyncHours } from "./dev-ai-posting-config.mjs";
import {
  PREVIEW_BRANCH,
  ensureClean,
  fetchTarget,
  git,
  heldLines,
  markConflict,
  mergeRef,
  parseTarget,
  readState,
  refreshPreview,
  targetKey,
  targetLabel,
  withLock,
  worktreeExists,
  writeState,
} from "./dev-ai-posting-preview-git.mjs";
import { previewServicePid, previewServicePlist, startPreviewService, stopPreviewService, usesPreviewService } from "./dev-ai-posting-preview-service.mjs";
import { assertPreviewWorktree, conflictLines, previewWebCache, removeWebCache, settle as settleSteps } from "./dev-ai-posting-preview-steps.mjs";
import { apiBuildProblem, readApiBuild, readLastApiBuild, rejectOnApiFailure, requestApiRestart, waitForApiBuild } from "./dev-api-build-status.mjs";
import { stopRegisteredDevLaunchers } from "./dev-launcher-ownership.mjs";
import { waitForHttpReady } from "./dev-service-readiness.mjs";

// Task 180. `pnpm dev:ai-posting:preview -- <branch|PR#>` merges an agent's
// branch into the permanent `local-preview` worktree that the local Nexeloq
// (pnpm dev:ai-posting, hot reload) runs from, so the owner sees the change on
// localhost at once. It never touches the copy of production, `pnpm dev:stop`
// or any worktree other than the preview one. docs/local-ai-posting.md.
const HOME = previewHome();
const WORKTREE = join(HOME, "worktree");
const STATE_FILE = join(HOME, "state.json");
const SYNC_STATE = ".env.ai-posting.sync.json";
const here = dirname(fileURLToPath(import.meta.url));
const sourceRepo = resolve(here, "../..");
const ports = resolveAiPostingPorts();
const webUrl = `http://localhost:${ports.web}`;

const args = process.argv.slice(2).filter((arg) => arg !== "--");
const flag = (name) => args.includes(name);
const quiet = flag("--quiet");
const say = (line) => !quiet && console.log(`[preview] ${line}`);

function pnpm(args, why) {
  say(`pnpm ${args.join(" ")} (${why})`);
  const result = spawnSync("pnpm", args, { cwd: WORKTREE, stdio: quiet ? "ignore" : "inherit" });
  if (result.status !== 0) throw new Error(`pnpm ${args.join(" ")} в worktree превью не удался; следующая команда превью повторит шаг`);
}

const install = () => pnpm(["install", "--frozen-lockfile", "--prefer-offline"], "зависимости изменились или worktree новый");

function ensureWorktree() {
  if (worktreeExists(WORKTREE)) return;
  mkdirSync(HOME, { recursive: true });
  git(sourceRepo, ["worktree", "prune"]);
  git(sourceRepo, ["fetch", "origin", "main"]);
  git(sourceRepo, ["worktree", "add", "-B", PREVIEW_BRANCH, WORKTREE, "refs/remotes/origin/main"]);
  say(`создан постоянный worktree превью: ${WORKTREE} (ветка ${PREVIEW_BRANCH}, только локально, не пушится)`);
  install();
}

/** Worktree root of whatever serves the web port right now (macOS/Linux lsof), or null. */
function runningStackRoot() {
  const lsof = (parts) => spawnSync("lsof", ["-nP", ...parts], { encoding: "utf8" }).stdout ?? "";
  const pid = /^p(\d+)/mu.exec(lsof([`-iTCP:${ports.web}`, "-sTCP:LISTEN", "-Fp"]))?.[1];
  const cwd = pid && /^n(.+)$/mu.exec(lsof(["-a", "-p", pid, "-d", "cwd", "-Fn"]))?.[1];
  return cwd ? cwd.replace(/\/apps\/web\/?$/u, "") : null;
}

/** The port alone is not enough: a Next that is restarting has no listener but keeps its lock file open. */
const webCacheInUse = () => {
  const lock = join(realpathSync(WORKTREE), "apps/web/.next/dev/lock");
  return stackRunsFromPreview() || Boolean(existsSync(lock) && spawnSync("lsof", ["-t", lock], { encoding: "utf8" }).stdout?.trim());
};

const isPreviewRoot = (root) => existsSync(root) && realpathSync(root) === realpathSync(WORKTREE);
const stackRunsFromPreview = () => {
  const root = runningStackRoot();
  return Boolean(root) && isPreviewRoot(root);
};

/** Refuses when the web port belongs to another checkout: its stack is never stopped by a restart or a cleanup. */
function assertPortNotForeign(consequence) {
  const root = runningStackRoot();
  if (root && !isPreviewRoot(root)) throw new Error(`Порт ${ports.web} занят стеком не из превью (${root}), он не остановлен; ${consequence}. Переключить стенд на превью: --start`);
}

function mainCheckoutEnvFile() {
  if (process.env.NEXELOQ_LOCAL_ENV_FILE) return process.env.NEXELOQ_LOCAL_ENV_FILE;
  const common = git(sourceRepo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).out;
  const candidate = join(dirname(common), ".env");
  return existsSync(candidate) ? candidate : "";
}

function assertPortFree() {
  const left = runningStackRoot();
  if (left) throw new Error(`Порт ${ports.web} всё ещё занят (${left}), стек превью не запущен. Останови этот процесс и повтори --start`);
}

/** Stops the stand for good: unloads its service and ends a launcher started without one. */
async function stopStack(worktree) {
  if (usesPreviewService(HOME)) await stopPreviewService();
  await stopRegisteredDevLaunchers([ports.api, ports.web], worktree);
}

/** The owner's stand runs as a launchd service, so it outlives the agent that starts it; any other home gets a detached process. */
async function launchStack(worktree) {
  const env = {
    ...process.env,
    NEXELOQ_LOCAL_PREVIEW: "1",
    NEXELOQ_LOCAL_STATE_DIR: HOME,
    NEXELOQ_LOCAL_PREVIEW_HOME: HOME,
    NEXELOQ_LOCAL_SYNC_HOURS: String(scheduledSyncHours()),
    ...(mainCheckoutEnvFile() ? { NEXELOQ_LOCAL_ENV_FILE: mainCheckoutEnvFile() } : {}),
  };
  if (usesPreviewService(HOME)) {
    // A launcher outside the service would hold the ports the service needs.
    const servicePid = previewServicePid();
    await stopRegisteredDevLaunchers([ports.api, ports.web], worktree, { except: servicePid || undefined });
    if (servicePid === null) assertPortFree();
    await startPreviewService(previewServicePlist({ home: HOME, worktree: WORKTREE, env }));
    return;
  }
  await stopRegisteredDevLaunchers([ports.api, ports.web], worktree);
  assertPortFree();
  const log = openSync(join(HOME, "stack.log"), "a");
  spawn(process.execPath, ["scripts/dev/dev-ai-posting.mjs"], { cwd: WORKTREE, detached: true, stdio: ["ignore", log, log], env }).unref();
}

/**
 * Starts (or restarts) the hot-reload stack from the preview worktree. Only
 * launchers registered for this very worktree are stopped. Another checkout is
 * stopped only by an explicit `--start` (`takeover`), whose purpose is the switch.
 */
async function startStack({ takeover = false } = {}) {
  const worktree = assertPreviewWorktree(HOME);
  if (!takeover) assertPortNotForeign("стек превью не перезапущен");
  const root = runningStackRoot();
  if (takeover && root && !isPreviewRoot(root)) {
    // Seed the sync snapshot state once so the scheduled sync cannot overwrite local settings.
    if (existsSync(join(root, SYNC_STATE)) && !existsSync(join(HOME, SYNC_STATE))) copyFileSync(join(root, SYNC_STATE), join(HOME, SYNC_STATE));
    say(`--start: останавливаю лаунчер AI-постинга другой копии (${root}); незакоммиченное там не трогаю`);
    await stopRegisteredDevLaunchers([ports.api, ports.web], realpathSync(root));
  }
  const since = Date.now();
  await launchStack(worktree);
  say(`стек запускается из превью (лог ${join(HOME, "stack.log")})`);
  // The launcher starts the web only after the API answers, so a failed API build ends the wait.
  const waiting = new AbortController();
  await Promise.race([
    waitForHttpReady(webUrl, { timeoutMs: 8 * 60_000 }),
    rejectOnApiFailure(apiBuildStatusFile(), worktree, { since, signal: waiting.signal }),
  ]).finally(() => waiting.abort());
  assertPortNotForeign("стек превью не запустился");
  say(`стек готов: ${webUrl}`);
}

/** Stops the preview launcher, deletes only the preview's apps/web/.next and starts the stack again. */
async function cleanWeb() {
  previewWebCache(HOME);
  assertPortNotForeign("ничего не тронуто");
  await stopStack(assertPreviewWorktree(HOME));
  try {
    say((await removeWebCache(HOME, { inUse: webCacheInUse })) ? "удалён apps/web/.next превью" : "apps/web/.next превью уже нет");
  } finally {
    // The service is unloaded here: a failed cleanup must not leave the stand down.
    await startStack();
  }
}

const apiBuild = () => readApiBuild(apiBuildStatusFile(), realpathSync(WORKTREE));

/** The check that the API build started at or after `since` is good and answers. */
const confirmApi = (since) => async () => {
  await waitForApiBuild(apiBuildStatusFile(), realpathSync(WORKTREE), { since });
  say(`API собран без ошибок, новая сборка отвечает на http://localhost:${ports.api}/api`);
};

/** Restarts only the API of the preview stack and returns the check of its new build. */
function restartApi() {
  const since = requestApiRestart(apiBuildStatusFile(), realpathSync(WORKTREE));
  if (since === null) {
    if (stackRunsFromPreview()) throw new Error("packages/shared пересобран, но API не перезапущен: стек поднят прежней версией лаунчера и на просьбу не ответит. Один раз: pnpm dev:ai-posting:preview -- --start");
    return undefined;
  }
  say("изменился packages/shared: перезапускаю только API и жду его сборку");
  return confirmApi(since);
}

/** `stackStarts`: the caller starts the whole stack next, which gives the API a new watcher anyway. */
const settle = (state, files, { stackStarts = false } = {}) =>
  settleSteps(state, files, {
    save: (next) => writeState(STATE_FILE, next),
    install,
    buildShared: () => pnpm(["--filter", "@telegram-system/shared", "build"], "изменился packages/shared"),
    restartApi: stackStarts ? () => undefined : restartApi,
    restart: async () => {
      if (!stackRunsFromPreview()) return undefined;
      const since = Date.now();
      await startStack();
      return apiBuild() ? confirmApi(since) : undefined;
    },
  });

const printConflicts = (state) => {
  for (const line of [...heldLines(state), ...conflictLines(state)]) console.log(`[preview] ${line}`);
};

/** Settles the merge and returns the rest of the report, to run without the lock: the API build can take minutes. */
async function report(label, files, state) {
  const confirmBuild = await settle(state, files);
  return async () => {
    await confirmBuild?.();
    printMerged(label, files);
  };
}

function printMerged(label, files) {
  if (stackRunsFromPreview()) {
    console.log(`[preview] ✓ ${label}: ${files.length} файл(ов) влито в ${PREVIEW_BRANCH}; видно на ${webUrl} (горячая перезагрузка, перезапуск не нужен; API подхватит за 10-60 с)`);
  } else {
    console.log(`[preview] ✓ ${label}: влито в ${PREVIEW_BRANCH}, но локальный стек идёт не из превью. Один раз: pnpm dev:ai-posting:preview -- --start (остановит только лаунчер AI-постинга и поднимет его из превью), после этого ${webUrl}`);
  }
}

async function main() {
  assertLocalMachine();
  const startOnly = flag("--start");
  const positional = args.filter((arg) => !arg.startsWith("--"));
  const finish = await withLock(join(HOME, ".lock"), async () => {
    ensureWorktree();
    const state = readState(STATE_FILE);
    // Every path settles after its git step: a pending step that a new merge fixes must not block that merge.
    if (flag("--status")) {
      const dirty = git(WORKTREE, ["status", "--porcelain"]).out;
      if (dirty) console.log(`[preview] !!! незакоммиченные изменения: ${dirty.split("\n").slice(0, 5).join(", ")}`);
      const merged = state.refs.filter((target) => !target.conflict);
      console.log(`[preview] worktree ${WORKTREE}, ветка ${PREVIEW_BRANCH} @ ${git(WORKTREE, ["rev-parse", "--short", "HEAD"]).out}; влито: ${merged.map(targetLabel).join(", ") || "ничего"}; стек из превью: ${stackRunsFromPreview() ? `да, ${webUrl}` : "нет"}`);
      printConflicts(state);
      const problem = apiBuildProblem(readLastApiBuild(apiBuildStatusFile(), realpathSync(WORKTREE)));
      for (const line of problem) console.log(`[preview] ${line}`);
      if (dirty || problem.length || state.held || merged.length < state.refs.length) process.exitCode = 2;
      return dirty ? undefined : settle(state, []);
    }
    ensureClean(WORKTREE);
    if (flag("--reset")) {
      git(WORKTREE, ["fetch", "origin", "main"]);
      git(WORKTREE, ["reset", "--hard", "refs/remotes/origin/main"]);
      state.refs = [];
      delete state.held;
      writeState(STATE_FILE, state);
      return report("сброс к origin/main", git(WORKTREE, ["diff", "--name-only", "ORIG_HEAD", "HEAD"], { allowFail: true }).out.split("\n").filter(Boolean), state);
    } else if (flag("--refresh")) {
      const { state: next, files, notes } = refreshPreview(WORKTREE, state);
      writeState(STATE_FILE, next);
      for (const note of notes) console.log(`[preview] ! ${note}`);
      // The launcher repeats this every few minutes: a kept preview is reported once, by the notes above.
      printConflicts({ ...next, held: undefined });
      if (files.length) return report("обновление с origin/main", files, next);
      say("без изменений");
      return settle(next, []);
    } else if (flag("--clean-web")) {
      await settle(state, [], { stackStarts: true });
      await cleanWeb();
    } else if (startOnly) {
      await settle(state, [], { stackStarts: true });
      await startStack({ takeover: true });
    } else {
      if (!positional[0]) throw new Error("Укажи ветку или номер PR: pnpm dev:ai-posting:preview -- <branch|PR#> (также --refresh, --reset, --start, --status, --clean-web)");
      const target = parseTarget(positional[0]);
      const ref = fetchTarget(WORKTREE, target);
      if (!ref) throw new Error(`${targetLabel(target)}: ветка не найдена ни на origin, ни локально (для PR из форка нужен номер PR)`);
      const result = mergeRef(WORKTREE, ref, targetLabel(target));
      const index = state.refs.findIndex((tracked) => targetKey(tracked) === targetKey(target));
      if (result.status === "conflict") {
        if (index >= 0) {
          state.refs[index] = markConflict(state.refs[index], result.conflicts);
          writeState(STATE_FILE, state);
        }
        throw Object.assign(new Error(`${targetLabel(target)} не влилась: конфликт в ${result.conflicts.join(", ") || "файлах"}. Превью не изменено (merge отменён). Влей в ветку свежий origin/main, разреши конфликт и повтори${index >= 0 ? " (ветка в списке, обновление повторит и само)" : ""}`), { conflicts: result.conflicts });
      }
      if (index >= 0) state.refs[index] = target;
      else state.refs.push(target);
      writeState(STATE_FILE, state);
      printConflicts(state);
      if (result.status !== "up-to-date") return report(targetLabel(target), result.files, state);
      say(`${targetLabel(target)} уже в превью (или влита в main), стек: ${webUrl}`);
      return settle(state, []);
    }
    return undefined;
  });
  await finish?.();
}

main().catch((error) => {
  console.error(`[preview] ${error instanceof Error ? error.message : String(error)}`);
  // For auto-preview.mjs: the files of a refused merge, apart from any other failure.
  if (error?.conflicts) console.error(`[preview-conflicts] ${JSON.stringify(error.conflicts)}`);
  process.exit(1);
});
