import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { assertLocalMachine, previewHome, resolveAiPostingPorts } from "./dev-ai-posting-config.mjs";
import {
  PREVIEW_BRANCH,
  classifyChanges,
  ensureClean,
  fetchTarget,
  git,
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

function install() {
  say("pnpm install (зависимости изменились или worktree новый)");
  const result = spawnSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: WORKTREE, stdio: quiet ? "ignore" : "inherit" });
  if (result.status !== 0) throw new Error("pnpm install в worktree превью не удался");
}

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

const stackRunsFromPreview = () => {
  const root = runningStackRoot();
  return Boolean(root) && realpathSync(root) === realpathSync(WORKTREE);
};

function mainCheckoutEnvFile() {
  if (process.env.NEXELOQ_LOCAL_ENV_FILE) return process.env.NEXELOQ_LOCAL_ENV_FILE;
  const common = git(sourceRepo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).out;
  const candidate = join(dirname(common), ".env");
  return existsSync(candidate) ? candidate : "";
}

/** Starts (or restarts) the hot-reload stack from the preview worktree; only the AI-posting launcher is stopped. */
async function startStack({ restart }) {
  const root = runningStackRoot();
  const fromPreview = Boolean(root) && realpathSync(root) === realpathSync(WORKTREE);
  if (fromPreview && !restart) return say(`стек уже идёт из превью: ${webUrl}`);
  if (root) {
    // Seed the sync snapshot state once so the scheduled sync cannot overwrite local settings.
    if (!fromPreview && existsSync(join(root, SYNC_STATE)) && !existsSync(join(HOME, SYNC_STATE))) copyFileSync(join(root, SYNC_STATE), join(HOME, SYNC_STATE));
    say(`останавливаю только лаунчер AI-постинга (${root}); незакоммиченное там не трогаю`);
    await stopRegisteredDevLaunchers([ports.api, ports.web], realpathSync(root));
  }
  const log = openSync(join(HOME, "stack.log"), "a");
  const child = spawn(process.execPath, ["scripts/dev/dev-ai-posting.mjs"], {
    cwd: WORKTREE,
    detached: true,
    stdio: ["ignore", log, log],
    env: {
      ...process.env,
      NEXELOQ_LOCAL_PREVIEW: "1",
      NEXELOQ_LOCAL_STATE_DIR: HOME,
      NEXELOQ_LOCAL_PREVIEW_HOME: HOME,
      ...(mainCheckoutEnvFile() ? { NEXELOQ_LOCAL_ENV_FILE: mainCheckoutEnvFile() } : {}),
    },
  });
  child.unref();
  say(`стек запускается из превью (лог ${join(HOME, "stack.log")})`);
  await waitForHttpReady(webUrl, { timeoutMs: 8 * 60_000 });
  say(`стек готов: ${webUrl}`);
}

/**
 * Dependency installs and stack restarts are recorded as pending in the state
 * before they run, so a failure is retried by the next preview command instead
 * of being forgotten because the merge itself is already in place.
 */
async function settle(state, files) {
  const changes = classifyChanges(files);
  const pending = { install: Boolean(state.pending?.install || changes.install), restart: Boolean(state.pending?.restart || changes.install || changes.prisma) };
  if (!pending.install && !pending.restart) return;
  state.pending = pending;
  writeState(STATE_FILE, state);
  if (pending.install) install();
  if (pending.restart && stackRunsFromPreview()) await startStack({ restart: true });
  delete state.pending;
  writeState(STATE_FILE, state);
}

async function report(label, files, state) {
  await settle(state, files);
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
  await withLock(join(HOME, ".lock"), async () => {
    ensureWorktree();
    ensureClean(WORKTREE);
    const state = readState(STATE_FILE);
    await settle(state, []);
    if (flag("--status")) {
      console.log(`[preview] worktree ${WORKTREE}, ветка ${PREVIEW_BRANCH} @ ${git(WORKTREE, ["rev-parse", "--short", "HEAD"]).out}; влито: ${state.refs.map(targetLabel).join(", ") || "ничего"}; стек из превью: ${stackRunsFromPreview() ? `да, ${webUrl}` : "нет"}`);
    } else if (flag("--reset")) {
      git(WORKTREE, ["fetch", "origin", "main"]);
      git(WORKTREE, ["reset", "--hard", "refs/remotes/origin/main"]);
      state.refs = [];
      writeState(STATE_FILE, state);
      await report("сброс к origin/main", git(WORKTREE, ["diff", "--name-only", "ORIG_HEAD", "HEAD"], { allowFail: true }).out.split("\n").filter(Boolean), state);
    } else if (flag("--refresh")) {
      const { state: next, files, notes } = refreshPreview(WORKTREE, state);
      writeState(STATE_FILE, next);
      for (const note of notes) console.log(`[preview] ! ${note}`);
      if (files.length) await report("обновление с origin/main", files, next);
      else say("без изменений");
    } else if (startOnly) {
      await startStack({ restart: true });
    } else {
      if (!positional[0]) throw new Error("Укажи ветку или номер PR: pnpm dev:ai-posting:preview -- <branch|PR#> (также --refresh, --reset, --start, --status)");
      const target = parseTarget(positional[0]);
      const ref = fetchTarget(WORKTREE, target);
      if (!ref) throw new Error(`${targetLabel(target)}: ветка не найдена ни на origin, ни локально (для PR из форка нужен номер PR)`);
      const result = mergeRef(WORKTREE, ref, targetLabel(target));
      if (result.status === "conflict") {
        throw new Error(`${targetLabel(target)} не влилась: конфликт в ${result.conflicts.join(", ") || "файлах"}. Превью не изменено (merge отменён). Влей в ветку свежий origin/main, разреши конфликт и повтори`);
      }
      if (!state.refs.some((tracked) => targetKey(tracked) === targetKey(target))) state.refs.push(target);
      writeState(STATE_FILE, state);
      if (result.status === "up-to-date") say(`${targetLabel(target)} уже в превью (или влита в main), стек: ${webUrl}`);
      else await report(targetLabel(target), result.files, state);
    }
  });
}

main().catch((error) => {
  console.error(`[preview] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
