import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_AI_POSTING_DATABASE,
  ENV_FILE_CANDIDATES,
  OWNER_DATABASE,
  aiPostingEnvironment,
  apiBuildStatusFile,
  assertLocalMachine,
  cleanBaseEnvironment,
  isolatedDatabaseUrl,
  localDevBotProblem,
  localReadonlyMtprotoEnvironment,
  localSystemBotEnvironment,
  shownSystemBotEnvironment,
  localTestBucketEnvironment,
  persistedLocalSecrets,
  readEnvFile,
  resolveAiPostingPorts,
  scheduledSyncHours,
} from "./dev-ai-posting-config.mjs";
import { assertDockerDatabase, psql, psqlValue } from "./dev-ai-posting-docker.mjs";
import {
  OWNERSHIP_MARKER,
  SYNC_REQUEST_FILE,
  readSyncState,
  runSync,
  syncSkipReason,
} from "./dev-ai-posting-sync.mjs";
import { assertPortAvailable } from "./dev-port-availability.mjs";
import { registerDevLauncher, stopOrphanedDevChildren, stopRegisteredDevLaunchers } from "./dev-launcher-ownership.mjs";
import { stopPreviewServiceOf } from "./dev-ai-posting-preview-service.mjs";
import { terminateDevChildren } from "./dev-process-termination.mjs";
import { waitForHttpReady } from "./dev-service-readiness.mjs";

// Local Nexeloq for configuring and reviewing AI posting on a sanitized,
// read-only copy of production. It never talks to Telegram and never writes
// to production: see docs/local-ai-posting.md for what is disabled and why.
const children = new Set();
let stopping = false;
let apiChild;
let syncing = false;
let recordChild = () => undefined;

function runStep(label, args, env) {
  const result = spawnSync("pnpm", args, { cwd: process.cwd(), env, encoding: "utf8", timeout: 10 * 60_000 });
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-8).join("\n");
    throw new Error(`${label} failed${detail ? `:\n${detail}` : ""}`);
  }
}

/** Every key any env file in the workspace could load by itself, to be blanked in the children. */
function allEnvFileContents(extraFile) {
  return Object.assign({}, ...[...ENV_FILE_CANDIDATES, extraFile].filter(Boolean).map((file) => readEnvFile(file)));
}

function stepEnvironment(env, databaseUrl) {
  return { ...cleanBaseEnvironment(), ...env.api, DATABASE_URL: databaseUrl };
}

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  await terminateDevChildren(children);
  process.exit(code);
}

function start(name, args, env) {
  const child = spawn("pnpm", args, {
    cwd: process.cwd(),
    env: { ...cleanBaseEnvironment(), TELEGRAM_DEV_MANAGED_LAUNCH: "1", ...env },
    stdio: ["ignore", "inherit", "inherit"],
    detached: process.platform !== "win32",
  });
  children.add(child);
  recordChild(child.pid);
  child.once("exit", (code, signal) => {
    // Kept in the set otherwise: pnpm can die alone and leave the rest of its group on the port.
    if (stopping || child.expected) return void children.delete(child);
    console.error(`[ai-posting] ${name} stopped (${signal || `code ${code ?? 1}`}); stopping the rest.`);
    void stop(code ?? 1);
  });
  return child;
}

async function main() {
  process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
  const ports = resolveAiPostingPorts();
  if (process.argv.includes("--stop")) {
    await stopPreviewServiceOf(process.cwd());
    await stopRegisteredDevLaunchers([ports.api, ports.web]);
    return;
  }
  assertLocalMachine();
  const envFile = process.env.NEXELOQ_LOCAL_ENV_FILE || ".env";
  const envFileContents = readEnvFile(envFile);
  const sourceDatabaseUrl = envFileContents.DATABASE_URL || process.env.DATABASE_URL;
  const databaseName = process.env.NEXELOQ_LOCAL_DATABASE_NAME || DEFAULT_AI_POSTING_DATABASE;
  const databaseUrl = isolatedDatabaseUrl(sourceDatabaseUrl, databaseName);
  const dbUser = decodeURIComponent(new URL(databaseUrl).username) || "postgres";
  // A launcher that was killed outright leaves its API and web on the ports.
  await stopOrphanedDevChildren();
  await Promise.all([
    assertPortAvailable(ports.api, "Nexeloq AI-posting API"),
    assertPortAvailable(ports.web, "Nexeloq AI-posting Web"),
  ]);
  // The loopback URL must reach the Docker container, not a tunnel to another server.
  await assertDockerDatabase(sourceDatabaseUrl, dbUser).catch((error) => {
    throw new Error(`${error.message}. Run: pnpm db:up`);
  });
  const openAiKey = envFileContents.INTERNAL_AI_OPENAI_API_KEY?.trim() || undefined;
  const env = aiPostingEnvironment({
    ports,
    databaseUrl,
    openAiKey,
    // Blank anything the API's, Prisma's or Next's own env-file lookup would load.
    envFileContents: { ...allEnvFileContents(envFile) },
    testBucket: localTestBucketEnvironment({ ...envFileContents, ...process.env }),
    systemBot: localSystemBotEnvironment(envFileContents, process.env),
    mtproto: localReadonlyMtprotoEnvironment(envFileContents),
    shownSystemBot: shownSystemBotEnvironment(envFileContents),
    secrets: persistedLocalSecrets(),
  });

  const botProblem = localDevBotProblem(envFileContents);
  if (botProblem) console.log(`[ai-posting] dev bot: off (${botProblem})`);

  const hasProduction = Boolean(envFileContents.DATABASE_URL_PRODUCTION);
  const databaseExists = psqlValue(dbUser, "postgres", `SELECT 1 FROM pg_database WHERE datname = '${databaseName}'`) === "1";
  if (!databaseExists) {
    if (!hasProduction) throw new Error(`The local database ${databaseName} does not exist yet: set DATABASE_URL_PRODUCTION (read-only copy source) in ${envFile}`);
    await runSync({ envFileContents, force: true, log: (line) => console.log(`[ai-posting] ${line}`) });
  }
  const base = stepEnvironment(env, databaseUrl);
  runStep("prisma migrate deploy", ["--filter", "api", "exec", "prisma", "migrate", "deploy"], base);
  runStep("prisma generate", ["--filter", "api", "exec", "prisma", "generate"], base);

  for (const signal of ["SIGINT", "SIGTERM", ...(process.platform === "win32" ? [] : ["SIGHUP"])]) {
    process.on(signal, () => {
      if (!stopping) console.error(`[ai-posting] ${new Date().toISOString()} launcher ${process.pid} got ${signal}; stopping.`);
      void stop();
    });
  }
  recordChild = registerDevLauncher([ports.api, ports.web], process.cwd(), { database: databaseName });
  const apiUrl = `http://127.0.0.1:${ports.api}/api`;
  const startApi = async () => {
    const status = process.env.NEXELOQ_LOCAL_PREVIEW === "1" ? { API_DEV_STATUS_FILE: apiBuildStatusFile() } : {};
    apiChild = start("API", ["--filter", "api", "dev"], { ...env.api, ...status });
    await waitForHttpReady(`${apiUrl}/health`);
  };
  await startApi();
  start("Web", ["--filter", "web", "exec", "next", "dev", "--port", String(ports.web)], env.web);
  await waitForHttpReady(`http://127.0.0.1:${ports.web}`);

  // One sync cycle: nothing is replaced while the owner has unsaved local automation work.
  const cycle = async (force) => {
    if (syncing || stopping) return;
    syncing = true;
    try {
      const reason = syncSkipReason({ user: dbUser, database: databaseName, force, hasProduction });
      if (reason) return console.log(`[ai-posting] sync skipped: ${reason}`);
      console.log("[ai-posting] sync: stopping the API for the database swap");
      apiChild.expected = true;
      await terminateDevChildren(new Set([apiChild]));
      children.delete(apiChild);
      try {
        // Checked again with the API stopped, so no edit can slip in between.
        const result = await runSync({ envFileContents, force, log: (line) => console.log(`[ai-posting] ${line}`) });
        if (!result.skipped) runStep("prisma migrate deploy", ["--filter", "api", "exec", "prisma", "migrate", "deploy"], base);
      } catch (error) {
        console.error(`[ai-posting] sync failed, keeping the current copy: ${error.message}`);
      }
      await startApi();
        } finally {
      syncing = false;
    }
  };
  const hours = databaseName === OWNER_DATABASE ? 0 : scheduledSyncHours();
  if (hasProduction && hours > 0) setInterval(() => void cycle(false), hours * 3_600_000).unref();
  // Preview mode (task 180): follow origin/main and the tracked agent branches without a manual step.
  const refreshMinutes = Number(process.env.NEXELOQ_LOCAL_PREVIEW_REFRESH_MINUTES ?? 5);
  if (process.env.NEXELOQ_LOCAL_PREVIEW === "1" && refreshMinutes > 0) {
    setInterval(() => {
      spawn(process.execPath, ["scripts/dev/dev-ai-posting-preview.mjs", "--refresh"], { cwd: process.cwd(), env: process.env, stdio: ["ignore", "inherit", "inherit"] }).once("error", () => undefined);
    }, refreshMinutes * 60_000).unref();
    console.log(`[ai-posting] preview: origin/main and tracked branches are merged in every ${refreshMinutes} min (pnpm dev:ai-posting:preview -- <branch|PR#> adds a branch at once)`);
  }
  process.on("SIGUSR2", () => {
    let force = false;
    try {
      force = Boolean(JSON.parse(readFileSync(SYNC_REQUEST_FILE, "utf8")).force);
      rmSync(SYNC_REQUEST_FILE, { force: true });
    } catch {
      // No request file: a plain (non-forced) sync.
    }
    void cycle(force);
  });

  console.log(`[ai-posting] Web  http://localhost:${ports.web}`);
  console.log(`[ai-posting] API  http://localhost:${ports.api}/api`);
  console.log(`[ai-posting] launcher PID ${process.pid}; stop with: pnpm dev:ai-posting:stop${process.env.NEXELOQ_LOCAL_PREVIEW === "1" ? " from this worktree (launchd restarts a killed stand)" : ` (or kill ${process.pid})`}`);
  console.log("[ai-posting] login: any user of the copy with their production email and password (password hashes are copied as is)");
  console.log(`[ai-posting] Telegram transport, scheduler, MTProto and CRM runtime are OFF; database ${databaseName} on localhost; ${readSyncState() ? `production snapshot from ${readSyncState().finishedAt}` : "no production copy"}`);
  console.log(`[ai-posting] sync: ${databaseName === OWNER_DATABASE ? "never, this is the owner's database" : hasProduction ? `${hours > 0 ? `every ${hours}h and ` : "scheduled replacement OFF, only "}on request (pnpm dev:ai-posting:sync)` : "off (no DATABASE_URL_PRODUCTION)"}`);
  console.log(`[ai-posting] AI: ${openAiKey ? "key loaded from env file" : "NO key (generation off)"}; workspace caps $2/day, $10/month, $0.5/request; at most 10 posts per generation; images need NEXELOQ_LOCAL_B2_* (a TEST bucket)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    void stop(1);
  });
}
