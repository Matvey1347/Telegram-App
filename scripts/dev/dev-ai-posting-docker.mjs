import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../apps/api/package.json", import.meta.url));

export const DB_CONTAINER = () => process.env.NEXELOQ_LOCAL_DB_CONTAINER || "telegram_system_postgres";

/** Runs a command inside the local Postgres container. Credentials never travel in argv. */
export function dockerExec(args, { input, env = {}, timeout = 10 * 60_000 } = {}) {
  const names = Object.keys(env);
  return spawnSync(
    "docker",
    ["exec", ...(input !== undefined ? ["-i"] : []), ...names.flatMap((name) => ["-e", name]), DB_CONTAINER(), ...args],
    { input, encoding: "utf8", timeout, maxBuffer: 1 << 29, env: { ...process.env, ...env } },
  );
}

export function psql(user, database, { sql, input, flags = [], timeout } = {}) {
  const args = ["psql", "-U", user, "-d", database, "-v", "ON_ERROR_STOP=1", "-q", ...flags, ...(sql ? ["-c", sql] : [])];
  return dockerExec(args, { input, timeout });
}

export function psqlValue(user, database, sql) {
  const result = psql(user, database, { sql, flags: ["-tA"] });
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr.split("\n")[0]}`);
  return result.stdout.trim();
}

/**
 * The URL is loopback, which could also be a tunnel to a remote server. Make
 * sure the server behind it is the Docker container: both must report the same
 * cluster system identifier.
 */
export async function assertDockerDatabase(databaseUrl, user = "postgres") {
  const inside = psqlValue(user, "postgres", "SELECT system_identifier FROM pg_control_system()");
  const { Client } = require("pg");
  const client = new Client({ connectionString: databaseUrl });
  try {
    await client.connect();
    const { rows } = await client.query("SELECT system_identifier FROM pg_control_system()");
    if (String(rows[0].system_identifier) !== inside) {
      throw new Error("DATABASE_URL does not reach the local Docker database; refusing to use it");
    }
  } finally {
    await client.end().catch(() => undefined);
  }
}
