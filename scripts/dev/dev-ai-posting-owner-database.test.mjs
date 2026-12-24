// The owner's local database must survive every sync path. Nothing here reaches a real database:
// `docker` is a stub on PATH that records the SQL it was asked to run.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { activateSnapshot, runSync, syncSkipReason } from "./dev-ai-posting-sync.mjs";

const OWNER = "telegram_system_ai_posting";
const OTHER = "zz_qa_ai_posting";
const root = fileURLToPath(new URL("../../", import.meta.url));
const REFUSAL = /telegram_system_ai_posting .*never replaced.*--force/su;
const CHANGES = /\b(DROP|ALTER|CREATE|INSERT)\b|pg_terminate_backend/u;

/**
 * A stub `docker` that knows which databases exist; `sql()` returns every statement it received.
 * The owner's database appears after `ownerAfter` questions about it; a rename onto an existing
 * database fails as in Postgres, and so do the renames listed in `failing` ("from>to").
 */
function stubDocker(t, databases, { ownerAfter = Infinity, failing = [] } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "owner-db-"));
  const log = join(directory, "sql.log");
  writeFileSync(join(directory, "docker"), `#!${process.execPath}
const args = process.argv.slice(2), sql = args[args.indexOf("-c") + 1] ?? "";
const fs = require("node:fs"), log = ${JSON.stringify(log)};
const asked = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("datname = '${OWNER}'").length - 1 : 0;
fs.appendFileSync(log, args.join(" ").replaceAll("\\n", " ") + "\\n");
const databases = [...${JSON.stringify(databases)}, ...(asked >= ${ownerAfter === Infinity ? 1e9 : ownerAfter} ? ["${OWNER}"] : [])];
const name = /FROM pg_database WHERE datname = '([^']+)'/.exec(sql)?.[1];
if (name && databases.includes(name)) console.log(sql.includes("shobj_description") ? "nexeloq-ai-posting-local" : "1");
const [, from, to] = /ALTER DATABASE "([^"]+)" RENAME TO "([^"]+)"/.exec(sql) ?? [];
if (to && (${JSON.stringify(failing)}.includes(from + ">" + to) || (to === "${OWNER}" && databases.includes(to)))) process.exit(1);
`);
  chmodSync(join(directory, "docker"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${directory}${delimiter}${path}`;
  t.after(() => {
    process.env.PATH = path;
    rmSync(directory, { recursive: true, force: true });
  });
  const envFile = join(directory, "env");
  // Neither address can be reached, so a missing refusal still copies nothing.
  writeFileSync(envFile, "DATABASE_URL=postgresql://u:p@localhost:1/telegram_system\nDATABASE_URL_PRODUCTION=postgresql://u:p@db.example.invalid/x\n");
  const env = { PATH: process.env.PATH, HOME: directory, TMPDIR: directory, NEXELOQ_LOCAL_STATE_DIR: directory, NEXELOQ_LOCAL_ENV_FILE: envFile, NEXELOQ_LOCAL_API_PORT: "45991", NEXELOQ_LOCAL_WEB_PORT: "45992" };
  return { directory, env, sql: () => (existsSync(log) ? readFileSync(log, "utf8") : "") };
}

const names = (live) => ({ user: "postgres", live, next: `${live}_next`, prev: `${live}_prev`, log: () => undefined });
const sync = (env, ...args) => spawnSync(process.execPath, ["scripts/dev/dev-ai-posting-sync.mjs", ...args], { cwd: root, env, encoding: "utf8", timeout: 20_000 });

// Whatever was answered before, the owner's database may exist by the next statement.
for (const ownerAfter of [0, 1, 2, 3]) {
  test(`the swap never touches the owner's database when it appears after ${ownerAfter} checks`, (t) => {
    const docker = stubDocker(t, [`${OWNER}_next`, `${OWNER}_prev`], { ownerAfter });
    try {
      activateSnapshot(names(OWNER));
      assert.notEqual(ownerAfter, 0, "an existing database must be refused");
    } catch (error) {
      assert.match(error.message, REFUSAL);
    }
    assert.doesNotMatch(docker.sql(), /DROP DATABASE|ALTER DATABASE "telegram_system_ai_posting(_prev)?"/u);
    assert.doesNotMatch(docker.sql(), /pg_terminate_backend.*'telegram_system_ai_posting'/u);
  });
}

test("the owner's database is still created when it is missing, and a copy set aside earlier is kept", (t) => {
  const docker = stubDocker(t, [`${OWNER}_next`, `${OWNER}_prev`]);
  activateSnapshot(names(OWNER));
  assert.match(docker.sql(), /ALTER DATABASE "telegram_system_ai_posting_next" RENAME TO "telegram_system_ai_posting"/u);
  assert.doesNotMatch(docker.sql(), /DROP DATABASE/u);
});

test("any other local copy is replaced as before", (t) => {
  const docker = stubDocker(t, [OTHER, `${OTHER}_next`, `${OTHER}_prev`]);
  activateSnapshot(names(OTHER));
  assert.match(docker.sql(), /DROP DATABASE "zz_qa_ai_posting_prev"[^]*"zz_qa_ai_posting" RENAME TO "zz_qa_ai_posting_prev"[^]*"zz_qa_ai_posting_next" RENAME TO "zz_qa_ai_posting"/u);
});

for (const restored of [true, false]) {
  test(`a failed swap of another copy says whether the previous one is back (${restored})`, (t) => {
    const back = `${OTHER}_prev>${OTHER}`;
    stubDocker(t, [OTHER, `${OTHER}_next`], { failing: [`${OTHER}_next>${OTHER}`, ...(restored ? [] : [back])] });
    assert.throws(() => activateSnapshot(names(OTHER)), restored ? /previous copy was restored/u : /still named zz_qa_ai_posting_prev/u);
  });
}

for (const force of [false, true]) {
  test(`a sync ${force ? "with" : "without"} --force and without a database name refuses before any copying`, async (t) => {
    const docker = stubDocker(t, [OWNER]);
    const result = sync(docker.env, ...(force ? ["--force"] : []));
    assert.equal(result.status, 1);
    assert.match(result.stderr, REFUSAL);
    assert.doesNotMatch(docker.sql(), CHANGES);
    await assert.rejects(runSync({ envFileContents: { DATABASE_URL: "postgresql://u:p@localhost:1/x", DATABASE_URL_PRODUCTION: "postgresql://u:p@db.example.invalid/x" }, force }), REFUSAL);
  });

  test(`the stand itself never replaces the owner's database (${force ? "forced request" : "scheduled"})`, () => {
    assert.match(syncSkipReason({ user: "postgres", database: OWNER, force, hasProduction: true }), REFUSAL);
  });
}

test("a forced request to a stand on another database goes through", () => {
  assert.equal(syncSkipReason({ user: "postgres", database: OTHER, force: true, hasProduction: true }), null);
});

/** A process registered as the running stand; it writes `signalled` when it is asked to sync. */
async function runningStand(t, docker, database) {
  const code = `import { registerDevLauncher } from "./scripts/dev/dev-launcher-ownership.mjs"; import { writeFileSync } from "node:fs";
process.on("SIGUSR2", () => { writeFileSync(${JSON.stringify(join(docker.directory, "signalled"))}, "1"); process.exit(0); });
registerDevLauncher([45991, 45992], process.cwd()${database ? `, { database: ${JSON.stringify(database)} }` : ""});
console.log("ready"); setInterval(() => undefined, 1000);`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { cwd: root, env: docker.env, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  await new Promise((resolve) => child.stdout.once("data", resolve));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  return { exited, signalled: () => existsSync(join(docker.directory, "signalled")) };
}

for (const [label, database, name, message] of [
  ["on the owner's database", OWNER, undefined, REFUSAL],
  ["on the owner's database while another one was asked for", OWNER, OTHER, /serves telegram_system_ai_posting, not zz_qa_ai_posting/u],
  ["started by an older version, which would replace whatever it serves", undefined, OTHER, /does not say which database it serves/u],
]) {
  test(`--force is not passed to a running stand ${label}`, async (t) => {
    const docker = stubDocker(t, [OWNER, OTHER]);
    const stand = await runningStand(t, docker, database);
    const result = sync({ ...docker.env, ...(name && { NEXELOQ_LOCAL_DATABASE_NAME: name }) }, "--force");
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, message);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(stand.signalled(), false);
  });
}

test("a running stand on the requested database is asked to sync", async (t) => {
  const docker = stubDocker(t, [OWNER, OTHER]);
  const stand = await runningStand(t, docker, OTHER);
  const result = sync({ ...docker.env, NEXELOQ_LOCAL_DATABASE_NAME: OTHER }, "--force");
  assert.equal(result.status, 0, result.stderr);
  await stand.exited;
  assert.equal(stand.signalled(), true);
});

for (const [script, standRuns] of [["dev-ai-posting-sync.mjs", true], ["dev-ai-posting-sync.mjs", false], ["dev-ai-posting.mjs", false]]) {
  test(`a connection string pasted as the database name is not printed (${script}${standRuns ? ", the stand runs" : ""})`, async (t) => {
    const docker = stubDocker(t, [OWNER]);
    const stand = standRuns && (await runningStand(t, docker, OTHER));
    const env = { ...docker.env, NEXELOQ_LOCAL_DATABASE_NAME: "postgresql://someone:hunter2@db.example.invalid/ai_posting" };
    const result = spawnSync(process.execPath, [`scripts/dev/${script}`, "--force"], { cwd: root, env, encoding: "utf8", timeout: 20_000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /NEXELOQ_LOCAL_DATABASE_NAME must be/u);
    assert.doesNotMatch(result.stdout + result.stderr, /hunter2|someone|example\.invalid/u);
    if (stand) assert.equal(stand.signalled(), false);
  });
}
