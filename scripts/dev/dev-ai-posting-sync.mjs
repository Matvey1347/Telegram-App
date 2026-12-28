import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_AI_POSTING_DATABASE,
  OWNER_DATABASE,
  OWNER_DATABASE_REFUSAL,
  cleanBaseEnvironment,
  isolatedDatabaseUrl,
  localDatabaseName,
  localDatabaseTarget,
  readEnvFile,
  resolveAiPostingPorts,
  syncStateDirectory,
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
import { findRegisteredDevLauncherRecords } from "./dev-launcher-ownership.mjs";

// Read-only copy of production into the isolated local database, sanitized
// before it goes live. Production is only ever read (pg_dump in a READ ONLY
// transaction, default_transaction_read_only=on); this file contains no write
// to it. See docs/local-ai-posting.md.
export const OWNERSHIP_MARKER = "nexeloq-ai-posting-local";
// The local preview (task 180) keeps these outside its worktree, in NEXELOQ_LOCAL_STATE_DIR.
const stateDirectory = syncStateDirectory(fileURLToPath(new URL("../../", import.meta.url)));
export const SYNC_STATE_FILE = `${stateDirectory}/.env.ai-posting.sync.json`;
export const SYNC_REQUEST_FILE = `${stateDirectory}/.env.ai-posting.sync-request.json`;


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
 * A sign-in made on this machine exists only here (task 9724): the new copy would
 * drop it. Secrets copied from production were all sanitized, so a readable row
 * in the previous copy is a local one. Rows travel on stdin, never in argv.
 */
function carryOverLocalConnections({ user, live, next }) {
  if (psqlValue(user, live, `SELECT to_regclass('public."AiProviderConnection"') IS NOT NULL`) !== "t") return 0;
  const json = psqlValue(user, live, `SELECT coalesce(jsonb_agg(c), '[]')::text FROM "AiProviderConnection" c WHERE c."secretEncrypted" NOT LIKE 'sanitized-%'`);
  const rows = JSON.parse(json);
  if (!rows.length) return 0;
  // Only columns both copies have: the stand may run migrations production does not have yet.
  const columns = psqlValue(user, next, "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'AiProviderConnection'")
    .split("\n")
    .filter((column) => Object.hasOwn(rows[0], column))
    .map((column) => `"${column}"`);
  const tag = `$carry_${randomBytes(8).toString("hex")}$`;
  const result = psql(user, next, {
    input: `INSERT INTO "AiProviderConnection" (${columns.join(", ")})
SELECT ${columns.join(", ")} FROM jsonb_populate_recordset(NULL::public."AiProviderConnection", ${tag}${json}${tag}::jsonb) r
WHERE EXISTS (SELECT 1 FROM "Workspace" w WHERE w."id" = r."workspaceId")
ON CONFLICT ("workspaceId", "kind") DO UPDATE SET ${columns.map((column) => `${column} = EXCLUDED.${column}`).join(", ")};
`,
  });
  // The psql output could quote the rows, so it is not repeated here.
  if (result.status !== 0) throw new Error("could not keep the local AI connections in the new copy");
  return rows.length;
}

const databaseExists = (user, name) => psqlValue(user, "postgres", `SELECT 1 FROM pg_database WHERE datname = '${name}'`) === "1";

/** Why the running stand must not replace its database now, or null when it may. */
export function syncSkipReason({ user, database, force, hasProduction }) {
  if (!hasProduction) return "DATABASE_URL_PRODUCTION is not set in the env file";
  // The stand runs on it, so it exists.
  if (database === OWNER_DATABASE) return OWNER_DATABASE_REFUSAL;
  if (force) return null;
  const state = readSyncState();
  const replace = "(pnpm dev:ai-posting:sync -- --force replaces the copy; a backup copy is kept)";
  // Without a snapshot record nobody can tell whether local settings were edited: never replace them unasked.
  if (!state) return `no snapshot record ${replace}`;
  return hasLocalChanges(user, database, state) ? `local automation settings changed since the last snapshot ${replace}` : null;
}

const renameDatabase = (user, from, to) => psql(user, "postgres", { sql: `ALTER DATABASE "${from}" RENAME TO "${to}"` }).status === 0;
const disconnect = (user, ...names) => psql(user, "postgres", {
  sql: `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN (${names.map((name) => `'${name}'`).join(", ")}) AND pid <> pg_backend_pid()`,
});

/**
 * Gives the finished staging copy its live name. The owner's database is only ever
 * created: there is no check to race with, Postgres itself refuses the name when it is taken.
 */
export function activateSnapshot({ user, live, next, prev, log = console.log }) {
  if (live !== OWNER_DATABASE) return replaceDatabase({ user, live, next, prev, log });
  disconnect(user, next);
  if (!renameDatabase(user, next, live)) {
    throw new Error(databaseExists(user, live) ? OWNER_DATABASE_REFUSAL : "could not activate the sanitized copy");
  }
}

/**
 * Puts the staging copy in place of the live one, which stays as `prev`. Local
 * AI connections are carried first (after the residue check: they are the only
 * real secrets the new copy may hold), so a failure there leaves the live
 * database as it was.
 */
function replaceDatabase({ user, live, next, prev, log }) {
  const replacing = databaseExists(user, live);
  if (replacing && carryOverLocalConnections({ user, live, next })) log("carried the AI connections made on this machine into the new copy");
  disconnect(user, live, next);
  // With no live database, `prev` may be the only copy of the local settings: it stays.
  if (replacing && databaseExists(user, prev)) psql(user, "postgres", { sql: `DROP DATABASE "${prev}"` });
  if (replacing && !renameDatabase(user, live, prev)) throw new Error("could not set the previous copy aside");
  if (renameDatabase(user, next, live)) return;
  if (!replacing) throw new Error("could not activate the sanitized copy");
  throw new Error(renameDatabase(user, prev, live)
    ? "could not activate the sanitized copy; the previous copy was restored"
    : `could not activate the sanitized copy, and the previous copy is still named ${prev}: rename it back to ${live} by hand`);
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
  // Refused early only to save the copying; activateSnapshot does not rely on this answer.
  if (live === OWNER_DATABASE && databaseExists(user, live)) throw new Error(OWNER_DATABASE_REFUSAL);
  await assertDockerDatabase(source, user);
  const exists = (name) => databaseExists(user, name);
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
  if (exists(next)) psql(user, "postgres", { sql: `DROP DATABASE "${next}"` });
  if (psql(user, "postgres", { sql: `CREATE DATABASE "${next}"` }).status !== 0) throw new Error("could not create the staging database");
  psql(user, "postgres", { sql: `COMMENT ON DATABASE "${next}" IS '${OWNERSHIP_MARKER}'` });
  try {
    log("copying production (read-only, nice 19)...");
    await runDump(dumpAndRestoreScript(next, user), productionEnvironment(productionUrl), log);
    log("sanitizing the copy...");
    const columns = parseColumns(psqlValue(user, next, SECRET_COLUMNS_QUERY.replaceAll("\n", " ")).replaceAll("\r", ""));
    for (const [label, sql] of [
      ["sanitize", buildSanitizeSql(columns)],
      ["redact", REDACT_SQL],
      ["residue check", buildResidueCheckSql(columns)],
      ["verify", VERIFY_SQL],
    ]) {
      const result = psql(user, next, { input: sql });
      if (result.status !== 0) throw new Error(`${label} failed: ${result.stderr.split("\n").find((line) => line.includes("ERROR")) ?? "see psql output"}`);
    }
    log("swapping the sanitized copy in...");
    activateSnapshot({ user, live, next, prev, log });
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
  const [running] = findRegisteredDevLauncherRecords([ports.api, ports.web]);
  if (running) {
    // The launcher syncs the database it serves, whatever this command was asked for.
    const requested = localDatabaseName(process.env.NEXELOQ_LOCAL_DATABASE_NAME || DEFAULT_AI_POSTING_DATABASE);
    if (requested === OWNER_DATABASE) throw new Error(OWNER_DATABASE_REFUSAL);
    if (!running.database) throw new Error(`the running launcher (PID ${running.pid}) does not say which database it serves; restart it first`);
    if (running.database !== requested) throw new Error(`the running launcher (PID ${running.pid}) serves ${running.database}, not ${requested}; nothing was requested from it`);
    // The launcher stops the API around the swap and restarts it.
    writeFileSync(SYNC_REQUEST_FILE, JSON.stringify({ force }), { mode: 0o600 });
    process.kill(running.pid, "SIGUSR2");
    console.log(`Sync requested from the running launcher (PID ${running.pid}); progress is in its log.`);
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
