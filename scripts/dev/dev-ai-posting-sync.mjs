import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_AI_POSTING_DATABASE,
  cleanBaseEnvironment,
  isolatedDatabaseUrl,
  localDatabaseTarget,
  readEnvFile,
  resolveAiPostingPorts,
} from "./dev-ai-posting-config.mjs";
import { DB_CONTAINER, assertDockerDatabase, psql, psqlValue } from "./dev-ai-posting-docker.mjs";
import {
  EXCLUDED_DATA_TABLES,
  REDACT_SQL,
  SECRET_COLUMNS_QUERY,
  VERIFY_SQL,
  buildResidueCheckSql,
  buildSanitizeSql,
  parseColumns,
} from "./dev-ai-posting-sanitize.mjs";
import { findRegisteredDevLaunchers } from "./dev-launcher-ownership.mjs";

// Read-only copy of production into the isolated local database, sanitized
// before it goes live. Production is only ever read (pg_dump in a READ ONLY
// transaction, default_transaction_read_only=on); this file contains no write
// to it. See docs/local-ai-posting.md.
export const OWNERSHIP_MARKER = "nexeloq-ai-posting-local";
export const LOGIN_FILE = ".env.ai-posting.login";
export const SYNC_STATE_FILE = ".env.ai-posting.sync.json";
export const SYNC_REQUEST_FILE = ".env.ai-posting.sync-request.json";

const require = createRequire(new URL("../../apps/api/package.json", import.meta.url));

export function localPassword() {
  if (process.env.NEXELOQ_LOCAL_ADMIN_PASSWORD) return process.env.NEXELOQ_LOCAL_ADMIN_PASSWORD;
  if (existsSync(LOGIN_FILE)) {
    const existing = readFileSync(LOGIN_FILE, "utf8").match(/^password=(.+)$/mu)?.[1];
    if (existing) return existing;
  }
  const password = randomBytes(18).toString("base64url");
  writeFileSync(LOGIN_FILE, `email=${localLoginEmail()}\npassword=${password}\n`, { mode: 0o600 });
  return password;
}

/** The account the launcher signs in as to apply AI limits; stored only in the ignored login file. */
export function localLoginEmail() {
  const fromFile = existsSync(LOGIN_FILE) ? readFileSync(LOGIN_FILE, "utf8").match(/^email=(.+)$/mu)?.[1] : undefined;
  return process.env.NEXELOQ_LOCAL_LOGIN_EMAIL || fromFile || "owner@nexeloq.local";
}

export function readSyncState() {
  try {
    return JSON.parse(readFileSync(SYNC_STATE_FILE, "utf8"));
  } catch {
    return null;
  }
}

/** Prod connection parameters as libpq environment variables, so no URL or password is ever in argv. */
export function productionEnvironment(productionUrl) {
  const url = new URL(productionUrl);
  if (!/^postgres(ql)?:$/u.test(url.protocol)) throw new Error("DATABASE_URL_PRODUCTION is not a Postgres URL");
  try {
    localDatabaseTarget(productionUrl);
  } catch {
    return {
      PGHOST: url.hostname.replace(/^\[(.*)\]$/u, "$1"),
      PGPORT: url.port || "5432",
      PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGSSLMODE: url.searchParams.get("sslmode") || "require",
      PGCHANNELBINDING: url.searchParams.get("channel_binding") || "prefer",
      // Reads only: the session itself refuses writes; lock waits are short so a
      // busy production table cannot be held up by the dump.
      PGOPTIONS: "-c default_transaction_read_only=on -c lock_timeout=10s",
    };
  }
  throw new Error("DATABASE_URL_PRODUCTION points at the local machine; refusing to treat it as production");
}

/**
 * Streams a plain-format dump straight into the staging database (no dump file
 * on disk). Neon-only column options (`SET (pg_attver=N)`) are not understood by
 * a vanilla Postgres and are dropped on the way.
 */
export function dumpAndRestoreScript(nextDatabase, user, excludedTables = EXCLUDED_DATA_TABLES) {
  if (!/^[a-z][a-z0-9_]{0,62}$/u.test(nextDatabase)) throw new Error("invalid staging database name");
  if (!/^[a-z_][a-z0-9_]{0,62}$/u.test(user)) throw new Error("invalid database user name");
  const excludes = excludedTables.map((table) => `--exclude-table-data='public."${table}"'`).join(" ");
  const unset = "-u PGHOST -u PGPORT -u PGDATABASE -u PGUSER -u PGPASSWORD -u PGSSLMODE -u PGCHANNELBINDING -u PGOPTIONS";
  return [
    "set -o pipefail;",
    `nice -n 19 pg_dump --format=plain --no-owner --no-acl ${excludes}`,
    `| sed -E '/^ALTER TABLE ONLY .* SET \\(pg_attver=[0-9]+\\);$/d'`,
    `| nice -n 19 env ${unset} psql --username ${user} --dbname ${nextDatabase} -v ON_ERROR_STOP=1 -q --single-transaction -o /dev/null`,
  ].join(" ");
}

function runDump(script, environment, log) {
  return new Promise((resolve, reject) => {
    const names = Object.keys(environment);
    const child = spawn(
      "docker",
      ["exec", ...names.flatMap((name) => ["-e", name]), DB_CONTAINER(), "bash", "-c", script],
      { env: { ...cleanBaseEnvironment(), ...environment }, stdio: ["ignore", "ignore", "pipe"] },
    );
    let errors = "";
    child.stderr.on("data", (chunk) => {
      errors = `${errors}${chunk}`.slice(-1500);
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) return resolve();
      log(`snapshot failed (exit ${code}): ${errors.replace(/postgres(ql)?:\/\/\S+/gu, "<url>").split("\n").slice(-4).join(" | ")}`);
      reject(new Error("production snapshot failed"));
    });
  });
}

const TRACKED_TABLES = [
  ["TelegramAiPostingSettings", "updatedAt"],
  ["TelegramAiPostingSettingsVersion", "createdAt"],
  ["TelegramAiPostingSphere", "updatedAt"],
  ["TelegramAiPostingLength", "updatedAt"],
  ["TelegramAiPostingRubric", "updatedAt"],
  ["TelegramAiPostingRubricLength", null],
  ["TelegramAiPostingNotificationPreference", "updatedAt"],
  ["TelegramChannel", "updatedAt"],
];

/** Row counts of the tracked automation tables: catches inserts and deletes that timestamps cannot. */
export function trackedCounts(user, database) {
  const sql = TRACKED_TABLES.map(([table]) => `(SELECT count(*) FROM "${table}")`).join(", ");
  return psqlValue(user, database, `SELECT ${sql}`);
}

/**
 * True when automation settings were changed locally after the last snapshot:
 * a newer timestamp (the snapshot finished after every row it contains, so no
 * grace period is needed) or a different row count (insert or delete).
 */
export function hasLocalChanges(user, database, state) {
  if (!state?.finishedAt) return false;
  const when = new Date(state.finishedAt).toISOString();
  const newer = TRACKED_TABLES.filter(([, column]) => column)
    .map(([table, column]) => `(SELECT count(*) FROM "${table}" WHERE "${column}" > '${when}')`).join(" + ");
  return Number(psqlValue(user, database, `SELECT ${newer}`)) > 0 || (state.trackedCounts && trackedCounts(user, database) !== state.trackedCounts);
}

/**
 * Builds the sanitized copy in a staging database, verifies it, and only then
 * swaps it in (the previous live database stays as `<name>_prev`).
 * Throws without touching the live database on any failure.
 */
export async function runSync({ envFileContents, force = false, log = console.log } = {}) {
  const productionUrl = envFileContents.DATABASE_URL_PRODUCTION || process.env.DATABASE_URL_PRODUCTION;
  if (!productionUrl) throw new Error("DATABASE_URL_PRODUCTION is not set in the env file; cannot copy production");
  const source = envFileContents.DATABASE_URL || process.env.DATABASE_URL;
  const liveUrl = isolatedDatabaseUrl(source, process.env.NEXELOQ_LOCAL_DATABASE_NAME || DEFAULT_AI_POSTING_DATABASE);
  const user = decodeURIComponent(new URL(liveUrl).username) || "postgres";
  const live = new URL(liveUrl).pathname.slice(1);
  const next = `${live}_next`;
  const prev = `${live}_prev`;
  await assertDockerDatabase(source, user);
  const exists = (name) => psqlValue(user, "postgres", `SELECT 1 FROM pg_database WHERE datname = '${name}'`) === "1";
  // Only databases this tool created (marked by a database comment) may be renamed or dropped.
  const owned = (name) => psqlValue(user, "postgres", `SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = '${name}'`) === OWNERSHIP_MARKER;
  for (const name of [live, next, prev]) {
    if (exists(name) && !owned(name)) throw new Error(`database ${name} exists but was not created by this tool (no ownership marker); refusing to replace it`);
  }

  const state = readSyncState();
  if (!force && exists(live) && state && hasLocalChanges(user, live, state)) {
    log("local automation settings changed since the last snapshot; sync skipped (run with --force to replace them; the previous copy is kept)");
    return { skipped: true };
  }

  const started = Date.now();
  const bcrypt = require("bcrypt");
  const passwordHash = bcrypt.hashSync(localPassword(), 10);
  if (exists(next)) psql(user, "postgres", { sql: `DROP DATABASE "${next}"` });
  if (psql(user, "postgres", { sql: `CREATE DATABASE "${next}"` }).status !== 0) throw new Error("could not create the staging database");
  psql(user, "postgres", { sql: `COMMENT ON DATABASE "${next}" IS '${OWNERSHIP_MARKER}'` });
  try {
    log("copying production (read-only, nice 19)...");
    await runDump(dumpAndRestoreScript(next, user), productionEnvironment(productionUrl), log);
    log("sanitizing the copy...");
    const columns = parseColumns(psqlValue(user, next, SECRET_COLUMNS_QUERY.replaceAll("\n", " ")).replaceAll("\r", ""));
    for (const [label, sql] of [
      ["sanitize", buildSanitizeSql(columns, { passwordHash })],
      ["redact", REDACT_SQL],
      ["residue check", buildResidueCheckSql(columns)],
      ["verify", VERIFY_SQL],
    ]) {
      const result = psql(user, next, { input: sql });
      if (result.status !== 0) throw new Error(`${label} failed: ${result.stderr.split("\n").find((line) => line.includes("ERROR")) ?? "see psql output"}`);
    }
    log("swapping the sanitized copy in...");
    psql(user, "postgres", {
      sql: `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${live}', '${next}') AND pid <> pg_backend_pid()`,
    });
    if (exists(prev)) psql(user, "postgres", { sql: `DROP DATABASE "${prev}"` });
    if (exists(live) && psql(user, "postgres", { sql: `ALTER DATABASE "${live}" RENAME TO "${prev}"` }).status !== 0) throw new Error("could not set the previous copy aside");
    if (psql(user, "postgres", { sql: `ALTER DATABASE "${next}" RENAME TO "${live}"` }).status !== 0) {
      psql(user, "postgres", { sql: `ALTER DATABASE "${prev}" RENAME TO "${live}"` });
      throw new Error("could not activate the sanitized copy; the previous copy was restored");
    }
  } catch (error) {
    if (exists(next)) psql(user, "postgres", { sql: `DROP DATABASE "${next}"` });
    throw error;
  }
  const result = { finishedAt: new Date().toISOString(), durationMs: Date.now() - started, snapshot: true, trackedCounts: trackedCounts(user, live) };
  writeFileSync(SYNC_STATE_FILE, JSON.stringify(result), { mode: 0o600 });
  log(`snapshot ready in ${Math.round(result.durationMs / 1000)}s`);
  return result;
}

async function main() {
  process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
  const force = process.argv.includes("--force");
  const ports = resolveAiPostingPorts();
  const running = findRegisteredDevLaunchers([ports.api, ports.web]);
  if (running.length) {
    // The launcher stops the API around the swap and restarts it.
    writeFileSync(SYNC_REQUEST_FILE, JSON.stringify({ force }), { mode: 0o600 });
    process.kill(running[0], "SIGUSR2");
    console.log(`Sync requested from the running launcher (PID ${running[0]}); progress is in its log.`);
    return;
  }
  const envFileContents = readEnvFile(process.env.NEXELOQ_LOCAL_ENV_FILE || ".env");
  await runSync({ envFileContents, force });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
