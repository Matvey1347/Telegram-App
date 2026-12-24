import assert from "node:assert/strict";
import test from "node:test";
import { dumpAndRestoreScript, productionEnvironment } from "./dev-ai-posting-sync.mjs";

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
