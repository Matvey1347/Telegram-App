import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_AI_POSTING_DATABASE,
  aiLimitRequests,
  aiPostingEnvironment,
  cleanBaseEnvironment,
  envAllowlist,
  isolatedDatabaseUrl,
  readEnvFile,
  resolveAiPostingPorts,
} from "./dev-ai-posting-config.mjs";
import { assertPortAvailable } from "./dev-port-availability.mjs";
import { registerDevLauncher, stopRegisteredDevLaunchers } from "./dev-launcher-ownership.mjs";
import { terminateDevChildren } from "./dev-process-termination.mjs";
import { waitForHttpReady } from "./dev-service-readiness.mjs";

// Local Nexeloq for reviewing AI-generated posts. It never talks to Telegram:
// see docs/local-ai-posting.md for what is disabled and why.
const LOGIN_FILE = ".env.ai-posting.login"; // ignored by .gitignore (.env*)
const children = new Set();
let stopping = false;

function spawnPnpm(args, options) {
  return spawn("pnpm", args, options);
}

function runStep(label, command, args, env) {
  const result = spawnSync(command, args, { cwd: process.cwd(), env, encoding: "utf8", timeout: 5 * 60_000 });
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-8).join("\n");
    throw new Error(`${label} failed${detail ? `:\n${detail}` : ""}`);
  }
}

/**
 * Creates the isolated database once. The migration history cannot be replayed
 * on an empty database (an old migration references a production workspace), so
 * the new database starts from the SCHEMA ONLY of the local development
 * database plus its migration history table; no rows of any other table are copied.
 */
function ensureDatabase(databaseUrl, sourceUrl) {
  const url = new URL(databaseUrl);
  const name = url.pathname.slice(1);
  const source = new URL(sourceUrl).pathname.slice(1);
  const user = decodeURIComponent(url.username) || "postgres";
  const container = process.env.NEXELOQ_LOCAL_DB_CONTAINER || "telegram_system_postgres";
  const docker = (args, input) => spawnSync("docker", ["exec", ...(input ? ["-i"] : []), container, ...args], { encoding: "utf8", input, timeout: 120_000, maxBuffer: 256 * 1024 * 1024 });
  const psql = (database, sql) => docker(["psql", "-U", user, "-d", database, "-tAc", sql]);
  const exists = psql("postgres", `SELECT 1 FROM pg_database WHERE datname = '${name}'`);
  if (exists.status !== 0) throw new Error(`Local Docker database is not reachable (container ${container}). Run: pnpm db:up`);
  if (exists.stdout.trim() === "1") return;
  if (psql("postgres", `CREATE DATABASE "${name}"`).status !== 0) throw new Error(`Could not create the isolated database ${name}`);
  try {
    for (const dumpArgs of [["-s"], ["-a", "-t", "_prisma_migrations"]]) {
      const dump = docker(["pg_dump", "-U", user, ...dumpArgs, source]);
      if (dump.status !== 0) throw new Error(`pg_dump of ${source} failed; run pnpm db:up and migrate the development database first`);
      const load = docker(["psql", "-U", user, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], dump.stdout);
      if (load.status !== 0) throw new Error("Could not load the schema into the isolated database");
    }
  } catch (error) {
    psql("postgres", `DROP DATABASE IF EXISTS "${name}"`);
    throw error;
  }
}

function adminPassword() {
  if (process.env.NEXELOQ_LOCAL_ADMIN_PASSWORD) return process.env.NEXELOQ_LOCAL_ADMIN_PASSWORD;
  if (existsSync(LOGIN_FILE)) return readFileSync(LOGIN_FILE, "utf8").match(/^password=(.+)$/mu)?.[1];
  const password = randomBytes(18).toString("base64url");
  writeFileSync(LOGIN_FILE, `email=owner@nexeloq.local\npassword=${password}\n`, { mode: 0o600 });
  return password;
}

/** Enables AI inside the spending caps, once: later owner changes are kept. */
async function applyAiLimits(apiUrl) {
  const login = await fetch(`${apiUrl}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "owner@nexeloq.local", password: adminPassword() }),
  });
  const token = (await login.json()).accessToken;
  const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };
  const current = await (await fetch(`${apiUrl}/operations/ai/config`, { headers })).json();
  if (current.settings?.enabled) return;
  for (const { method, path, body } of aiLimitRequests()) {
    const response = await fetch(`${apiUrl}${path}`, { method, headers, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`AI limit setup failed (${path}: HTTP ${response.status})`);
  }
}

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  await terminateDevChildren(children);
  process.exit(code);
}

function start(name, args, env) {
  const child = spawnPnpm(args, {
    cwd: process.cwd(),
    env: { ...cleanBaseEnvironment(), TELEGRAM_DEV_MANAGED_LAUNCH: "1", ...env },
    stdio: ["ignore", "inherit", "inherit"],
    detached: process.platform !== "win32",
  });
  children.add(child);
  child.once("exit", (code, signal) => {
    children.delete(child);
    if (stopping) return;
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
  const databaseUrl = isolatedDatabaseUrl(
    sourceDatabaseUrl,
    process.env.NEXELOQ_LOCAL_DATABASE_NAME || DEFAULT_AI_POSTING_DATABASE,
  );
  await Promise.all([
    assertPortAvailable(ports.api, "Nexeloq AI-posting API"),
    assertPortAvailable(ports.web, "Nexeloq AI-posting Web"),
  ]);
  const openAiKey = envFileContents.INTERNAL_AI_OPENAI_API_KEY?.trim() || undefined;
  const env = aiPostingEnvironment({
    ports,
    databaseUrl,
    openAiKey,
    // Also blank anything the API's own ../../.env lookup would load.
    envFileContents: { ...readEnvFile(".env"), ...envFileContents },
    allowlist: envAllowlist(),
  });

  ensureDatabase(databaseUrl, sourceDatabaseUrl);
  const base = cleanBaseEnvironment();
  runStep("prisma migrate deploy", "pnpm", ["--filter", "api", "exec", "prisma", "migrate", "deploy"], { ...base, DATABASE_URL: databaseUrl });
  runStep("prisma generate", "pnpm", ["--filter", "api", "exec", "prisma", "generate"], { ...base, DATABASE_URL: databaseUrl });
  runStep("local seed", "pnpm", ["--filter", "api", "exec", "ts-node", "prisma/seed-ai-posting-local.ts"], { ...base, DATABASE_URL: databaseUrl, AI_POSTING_ADMIN_PASSWORD: adminPassword() });

  for (const signal of ["SIGINT", "SIGTERM", ...(process.platform === "win32" ? [] : ["SIGHUP"])]) {
    process.on(signal, () => void stop());
  }
  registerDevLauncher([ports.api, ports.web]);
  start("API", ["--filter", "api", "dev"], env.api);
  await waitForHttpReady(`http://127.0.0.1:${ports.api}/api/health`);
  if (openAiKey) await applyAiLimits(`http://127.0.0.1:${ports.api}/api`);
  start("Web", ["--filter", "web", "exec", "next", "dev", "--port", String(ports.web)], env.web);
  await waitForHttpReady(`http://127.0.0.1:${ports.web}`);

  console.log(`[ai-posting] Web  http://localhost:${ports.web}`);
  console.log(`[ai-posting] API  http://localhost:${ports.api}/api`);
  console.log(`[ai-posting] launcher PID ${process.pid}; stop with: pnpm dev:ai-posting:stop (or kill ${process.pid})`);
  console.log(`[ai-posting] login: owner@nexeloq.local, password in ${LOGIN_FILE} (ignored by git)`);
  console.log(`[ai-posting] Telegram transport, scheduler, MTProto and CRM runtime are OFF; database ${new URL(databaseUrl).pathname.slice(1)} on localhost`);
  console.log(`[ai-posting] AI: ${openAiKey ? "key loaded from env file" : "NO key (generation off)"}; workspace caps $2/day, $10/month, $0.5/request; at most 10 posts per generation; images need NEXELOQ_LOCAL_ALLOW_B2=YES`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    void stop(1);
  });
}

