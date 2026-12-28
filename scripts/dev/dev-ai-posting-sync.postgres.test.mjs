// Runs on throwaway databases of the local Docker Postgres; skipped without it.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { dockerExec, psql, psqlValue } from "./dev-ai-posting-docker.mjs";
import { activateSnapshot } from "./dev-ai-posting-sync.mjs";

const probe = dockerExec(["printenv", "POSTGRES_USER"], { timeout: 20_000 });
const skip = probe.status === 0 ? false : "local Postgres container is not running (pnpm db:up)";
const user = probe.stdout?.trim() || "postgres";

const SCHEMA = `CREATE TABLE "Workspace" ("id" text PRIMARY KEY);
CREATE TABLE "AiProviderConnection" ("id" text PRIMARY KEY, "workspaceId" text NOT NULL REFERENCES "Workspace",
  "kind" text NOT NULL, "secretEncrypted" text NOT NULL, "createdAt" timestamp NOT NULL DEFAULT now(),
  UNIQUE ("workspaceId", "kind"));`;

const run = (database, input) => {
  const result = psql(user, database, { input });
  assert.equal(result.status, 0, result.stderr);
};
const workspace = (id) => `INSERT INTO "Workspace" VALUES ('${id}');`;
const connection = (workspaceId, secret) =>
  `INSERT INTO "AiProviderConnection" ("id", "workspaceId", "kind", "secretEncrypted") VALUES ('${randomUUID()}', '${workspaceId}', 'CHATGPT', '${secret}');`;
const secrets = (database) =>
  psqlValue(user, database, `SELECT coalesce(string_agg("workspaceId" || '=' || "secretEncrypted", ',' ORDER BY "workspaceId"), '') FROM "AiProviderConnection"`);

/** A live copy with a local sign-in and a freshly sanitized staging copy of the same workspaces. */
function copies(t) {
  const name = `zz_carry_${randomBytes(6).toString("hex")}`;
  const [live, next, prev] = [name, `${name}_next`, `${name}_prev`];
  t.after(() => {
    for (const database of [live, next, prev]) psql(user, "postgres", { sql: `DROP DATABASE IF EXISTS "${database}"` });
  });
  const [signedIn, copied, removed] = ["a", "b", "c"].map((prefix) => `${prefix}-${randomUUID()}`);
  for (const database of [live, next]) {
    assert.equal(psql(user, "postgres", { sql: `CREATE DATABASE "${database}"` }).status, 0);
    run(database, SCHEMA + workspace(signedIn) + workspace(copied));
  }
  run(live, connection(signedIn, "local$+/=") + connection(copied, "sanitized-old") + workspace(removed) + connection(removed, "gone"));
  run(next, connection(signedIn, "sanitized-new") + connection(copied, "sanitized-new"));
  return { live, next, prev, signedIn, copied };
}

test("a ChatGPT sign-in made on this machine survives the swap; sanitized production rows are not carried", { skip }, (t) => {
  const { live, next, prev, signedIn, copied } = copies(t);
  activateSnapshot({ user, live, next, prev, log: () => undefined });
  assert.equal(secrets(live), `${signedIn}=local$+/=,${copied}=sanitized-new`);
});

test("a connection that cannot be carried leaves the live database in place", { skip }, (t) => {
  const { live, next, prev, signedIn } = copies(t);
  // The new copy demands a value the old rows cannot provide.
  run(next, `DELETE FROM "AiProviderConnection"; ALTER TABLE "AiProviderConnection" ADD COLUMN "required" text NOT NULL;`);
  const before = secrets(live);
  assert.throws(() => activateSnapshot({ user, live, next, prev, log: () => undefined }), /local AI connections/u);
  assert.equal(secrets(live), before);
  assert.match(before, new RegExp(`${signedIn}=local`, "u"));
  assert.equal(psqlValue(user, "postgres", `SELECT count(*) FROM pg_database WHERE datname = '${prev}'`), "0");
});
