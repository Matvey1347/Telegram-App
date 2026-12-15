import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_AI_POSTING_DATABASE,
  ENV_FILE_CANDIDATES,
  aiLimitRequests,
  aiPostingEnvironment,
  cleanBaseEnvironment,
  isolatedDatabaseUrl,
  localTestBucketEnvironment,
  readEnvFile,
  resolveAiPostingPorts,
} from "./dev-ai-posting-config.mjs";
import { assertDockerDatabase, psql, psqlValue } from "./dev-ai-posting-docker.mjs";
import {
  LOGIN_FILE,
  OWNERSHIP_MARKER,
  SYNC_REQUEST_FILE,
  hasLocalChanges,
  localLoginEmail,
  localPassword,
  readSyncState,
  runSync,
} from "./dev-ai-posting-sync.mjs";
import { assertPortAvailable } from "./dev-port-availability.mjs";
import { registerDevLauncher, stopRegisteredDevLaunchers } from "./dev-launcher-ownership.mjs";
import { terminateDevChildren } from "./dev-process-termination.mjs";
import { waitForHttpReady } from "./dev-service-readiness.mjs";

// Local Nexeloq for configuring and reviewing AI posting on a sanitized,
// read-only copy of production. It never talks to Telegram and never writes
// to production: see docs/local-ai-posting.md for what is disabled and why.
const children = new Set();
let stopping = false;
let apiChild;
let syncing = false;

function runStep(label, args, env) {
  const result = spawnSync("pnpm", args, { cwd: process.cwd(), env, encoding: "utf8", timeout: 10 * 60_000 });
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-8).join("\n");
    throw new Error(`${label} failed${detail ? `:\n${detail}` : ""}`);
  }
}

/**
 * Fallback when production cannot be copied (no DATABASE_URL_PRODUCTION): a
 * fresh database from the SCHEMA ONLY of the local development database plus its
 * migration history (migrations cannot be replayed on an empty database), then
 * a seeded test workspace. No rows of any other table are copied.
 */
function createSchemaOnlyDatabase(databaseUrl, sourceUrl) {
  const url = new URL(databaseUrl);
  const name = url.pathname.slice(1);
  const source = new URL(sourceUrl).pathname.slice(1);
  const user = decodeURIComponent(url.username) || "postgres";
  if (psql(user, "postgres", { sql: `CREATE DATABASE "${name}"` }).status !== 0) throw new Error(`Could not create the isolated database ${name}`);
  psql(user, "postgres", { sql: `COMMENT ON DATABASE "${name}" IS '${OWNERSHIP_MARKER}'` });
  try {
    for (const dumpArgs of [["-s"], ["-a", "-t", "_prisma_migrations"]]) {
      const dump = spawnSync("docker", ["exec", process.env.NEXELOQ_LOCAL_DB_CONTAINER || "telegram_system_postgres", "pg_dump", "-U", user, ...dumpArgs, source], { encoding: "utf8", maxBuffer: 1 << 28 });
      if (dump.status !== 0) throw new Error(`pg_dump of ${source} failed; run pnpm db:up and migrate the development database first`);
      if (psql(user, name, { input: dump.stdout }).status !== 0) throw new Error("Could not load the schema into the isolated database");
    }
  } catch (error) {
    psql(user, "postgres", { sql: `DROP DATABASE IF EXISTS "${name}"` });
    throw error;
  }
}

/** Every key any env file in the workspace could load by itself, to be blanked in the children. */
function allEnvFileContents(extraFile) {
  return Object.assign({}, ...[...ENV_FILE_CANDIDATES, extraFile].filter(Boolean).map((file) => readEnvFile(file)));
}

function stepEnvironment(env, databaseUrl) {
  return { ...cleanBaseEnvironment(), ...env.api, DATABASE_URL: databaseUrl };
}

async function applyAiLimits(apiUrl) {
  const login = await fetch(`${apiUrl}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: localLoginEmail(), password: localPassword() }),
  });
  if (!login.ok) throw new Error(`login as ${localLoginEmail() ? "the local owner" : "?"} failed (HTTP ${login.status})`);
  const headers = { "content-type": "application/json", authorization: `Bearer ${(await login.json()).accessToken}` };
  const current = await (await fetch(`${apiUrl}/operations/ai/config`, { headers })).json();
  const enabled = new Set((current.categories ?? []).filter((category) => category.enabled).map((category) => category.category));
  for (const request of aiLimitRequests()) {
    const category = request.path.startsWith("/operations/ai/categories/") ? request.path.split("/").pop() : null;
    if (category ? enabled.has(category) : current.settings?.enabled) continue;
    const response = await fetch(`${apiUrl}${request.path}`, { method: request.method, headers, body: JSON.stringify(request.body) });
    if (!response.ok) throw new Error(`AI limit setup failed (${request.path}: HTTP ${response.status})`);
  }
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
  child.once("exit", (code, signal) => {
    children.delete(child);
    if (stopping || child.expected) return;
    console.error(`[ai-posting] ${name} stopped (${signal || `code ${code ?? 1}`}); stopping the rest.`);
    void stop(code ?? 1);
  });
  return child;
}

async function main() {
  process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
  const ports = resolveAiPostingPorts();
  if (process.argv.includes("--stop")) {
    await stopRegisteredDevLaunchers([ports.api, ports.web]);
    return;
  }
  const envFile = process.env.NEXELOQ_LOCAL_ENV_FILE || ".env";
  const envFileContents = readEnvFile(envFile);
  const sourceDatabaseUrl = envFileContents.DATABASE_URL || process.env.DATABASE_URL;
  const databaseName = process.env.NEXELOQ_LOCAL_DATABASE_NAME || DEFAULT_AI_POSTING_DATABASE;
  const databaseUrl = isolatedDatabaseUrl(sourceDatabaseUrl, databaseName);
  const dbUser = decodeURIComponent(new URL(databaseUrl).username) || "postgres";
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
  });

  const hasProduction = Boolean(envFileContents.DATABASE_URL_PRODUCTION);
  const databaseExists = psqlValue(dbUser, "postgres", `SELECT 1 FROM pg_database WHERE datname = '${databaseName}'`) === "1";
  if (!databaseExists) {
    if (hasProduction) await runSync({ envFileContents, force: true, log: (line) => console.log(`[ai-posting] ${line}`) });
    else createSchemaOnlyDatabase(databaseUrl, sourceDatabaseUrl);
  }
  const base = stepEnvironment(env, databaseUrl);
  runStep("prisma migrate deploy", ["--filter", "api", "exec", "prisma", "migrate", "deploy"], base);
  runStep("prisma generate", ["--filter", "api", "exec", "prisma", "generate"], base);
  if (!readSyncState()) {
    runStep("local seed", ["--filter", "api", "exec", "ts-node", "prisma/seed-ai-posting-local.ts"], { ...base, AI_POSTING_ADMIN_PASSWORD: localPassword() });
  }

  for (const signal of ["SIGINT", "SIGTERM", ...(process.platform === "win32" ? [] : ["SIGHUP"])]) {
    process.on(signal, () => void stop());
  }
  registerDevLauncher([ports.api, ports.web]);
  const apiUrl = `http://127.0.0.1:${ports.api}/api`;
  const startApi = async () => {
    apiChild = start("API", ["--filter", "api", "dev"], env.api);
    await waitForHttpReady(`${apiUrl}/health`);
  };
  await startApi();
  if (openAiKey) await applyAiLimits(apiUrl).catch((error) => console.error(`[ai-posting] ${error.message}`));
  start("Web", ["--filter", "web", "exec", "next", "dev", "--port", String(ports.web)], env.web);
  await waitForHttpReady(`http://127.0.0.1:${ports.web}`);

  // One sync cycle: nothing is replaced while the owner has unsaved local automation work.
  const cycle = async (force) => {
    if (syncing || stopping) return;
    syncing = true;
    try {
      if (!hasProduction) return console.log("[ai-posting] sync skipped: DATABASE_URL_PRODUCTION is not set in the env file");
      const state = readSyncState();
      if (!force && state && hasLocalChanges(dbUser, databaseName, state)) {
        return console.log("[ai-posting] scheduled sync skipped: local automation settings changed since the last snapshot (pnpm dev:ai-posting:sync -- --force replaces them; a backup copy is kept)");
      }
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
      if (openAiKey) await applyAiLimits(apiUrl).catch((error) => console.error(`[ai-posting] ${error.message}`));
    } finally {
      syncing = false;
    }
  };
  const hours = Number(process.env.NEXELOQ_LOCAL_SYNC_HOURS ?? 6);
  if (hasProduction && hours > 0) setInterval(() => void cycle(false), hours * 3_600_000).unref();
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
  console.log(`[ai-posting] launcher PID ${process.pid}; stop with: pnpm dev:ai-posting:stop (or kill ${process.pid})`);
  console.log(`[ai-posting] login: any user of the copy; the shared local password is in ${LOGIN_FILE} (ignored by git)`);
  console.log(`[ai-posting] Telegram transport, scheduler, MTProto and CRM runtime are OFF; database ${databaseName} on localhost; ${readSyncState() ? `production snapshot from ${readSyncState().finishedAt}` : "seeded test data (no production copy)"}`);
  console.log(`[ai-posting] sync: ${hasProduction ? `every ${hours}h and on request (pnpm dev:ai-posting:sync)` : "off (no DATABASE_URL_PRODUCTION)"}`);
  console.log(`[ai-posting] AI: ${openAiKey ? "key loaded from env file" : "NO key (generation off)"}; workspace caps $2/day, $10/month, $0.5/request; at most 10 posts per generation; images need NEXELOQ_LOCAL_B2_* (a TEST bucket)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    void stop(1);
  });
}
