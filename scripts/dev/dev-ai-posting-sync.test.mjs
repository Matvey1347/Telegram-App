import assert from "node:assert/strict";
import test from "node:test";
import { carryOverLocalConnections, dumpAndRestoreScript, productionEnvironment } from "./dev-ai-posting-sync.mjs";

test("production is read through libpq variables in a read-only session, never argv", () => {
  const env = productionEnvironment("postgresql://reader:p%40ss@db.example.neon.tech:5432/appdb?sslmode=require");
  assert.equal(env.PGHOST, "db.example.neon.tech");
  assert.equal(env.PGPASSWORD, "p@ss");
  assert.match(env.PGOPTIONS, /default_transaction_read_only=on/u);
  assert.equal(env.PGSSLMODE, "require");
});

test("a local URL is never accepted as the production source", () => {
  assert.throws(() => productionEnvironment("postgresql://u:p@localhost:5433/telegram_system"), /local machine/u);
  assert.throws(() => productionEnvironment("mysql://u:p@db.example.com/x"), /Postgres/u);
});

test("the snapshot is a niced pg_dump streamed into the staging database only", () => {
  const script = dumpAndRestoreScript("telegram_system_ai_posting_next", "postgres");
  assert.match(script, /^set -o pipefail; nice -n 19 pg_dump --format=plain/u);
  assert.match(script, /--exclude-table-data='public\."ScheduledTaskRun"'/u);
  assert.match(script, /pg_attver/u);
  // The restore half runs with the production connection variables removed.
  assert.match(script, /env -u PGHOST[^|]*-u PGPASSWORD[^|]*-u PGOPTIONS psql --username postgres --dbname telegram_system_ai_posting_next/u);
  assert.ok(!/INSERT|UPDATE|DELETE|DROP/u.test(script.split("| nice -n 19 env")[0]), "the production side runs pg_dump only");
  assert.throws(() => dumpAndRestoreScript("x; drop", "postgres"), /staging database name/u);
});

test("shell arguments are validated before they reach bash", () => {
  assert.throws(() => dumpAndRestoreScript("telegram_system_ai_posting_next", "post gres; id"), /user name/u);
});

test("a ChatGPT sign-in made on this machine survives the sync; copied production connections are not carried", () => {
  const local = { id: "c1", workspaceId: "w1", kind: "CHATGPT", secretEncrypted: "cipher$q$", removedColumn: 1 };
  const asked = [];
  const written = [];
  const query = (_user, database, sql) => {
    asked.push([database, sql]);
    if (sql.includes("to_regclass")) return "t";
    if (sql.includes("information_schema")) return ["id", "workspaceId", "kind", "secretEncrypted", "addedColumn"].join("\n");
    return JSON.stringify([local]);
  };
  const run = (_user, database, { input }) => (written.push([database, input]), { status: 0 });
  assert.equal(carryOverLocalConnections({ user: "postgres", live: "live", next: "next", query, run }), 1);
  const [database, read] = asked.find(([, sql]) => sql.includes("jsonb_agg"));
  assert.equal(database, "live");
  // Every production row in the previous copy was sanitized: only real local secrets are taken.
  assert.match(read, /"secretEncrypted" NOT LIKE 'sanitized-%'/u);
  const [target, sql] = written[0];
  assert.equal(target, "next");
  assert.match(sql, /INSERT INTO "AiProviderConnection" \("id", "workspaceId", "kind", "secretEncrypted"\)/u);
  assert.match(sql, /ON CONFLICT \("workspaceId", "kind"\) DO UPDATE SET "id" = EXCLUDED\."id"/u);
  assert.match(sql, /WHERE EXISTS \(SELECT 1 FROM "Workspace"/u);
  assert.ok(sql.includes(JSON.stringify([local])));
});

test("the sync stops before the swap when a local connection cannot be kept", () => {
  const query = (_user, _database, sql) => (sql.includes("to_regclass") ? "t" : sql.includes("information_schema") ? "id" : '[{"id":"c1"}]');
  const run = () => ({ status: 1, stderr: "ERROR: boom" });
  assert.throws(() => carryOverLocalConnections({ user: "postgres", live: "live", next: "next", query, run }), /local AI connections/u);
});

test("a previous copy without connections writes nothing", () => {
  const run = () => assert.fail("nothing to write");
  for (const rows of ["[]", null]) {
    const query = (_user, _database, sql) => (sql.includes("to_regclass") ? (rows ? "t" : "f") : rows);
    assert.equal(carryOverLocalConnections({ user: "postgres", live: "live", next: "next", query, run }), 0);
  }
});
