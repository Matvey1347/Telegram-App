import assert from "node:assert/strict";
import test from "node:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aiPostingEnvironment,
  blankedEnvironment,
  cleanBaseEnvironment,
  ENV_FILE_CANDIDATES,
  isolatedDatabaseUrl,
  localReadonlyMtprotoEnvironment,
  localSystemBotEnvironment,
  localTestBucketEnvironment,
  localDatabaseTarget,
  persistedLocalSecrets,
  resolveAiPostingPorts,
  scheduledSyncHours,
  shownSystemBotEnvironment,
} from "./dev-ai-posting-config.mjs";

test("ports default to a unique pair and honour overrides", () => {
  assert.deepEqual(resolveAiPostingPorts({}), { api: 4310, web: 3310 });
  assert.deepEqual(resolveAiPostingPorts({ NEXELOQ_LOCAL_API_PORT: "4410", NEXELOQ_LOCAL_WEB_PORT: "3410" }), { api: 4410, web: 3410 });
});

test("ports reject other dev servers, duplicates and invalid values", () => {
  for (const reserved of ["3000", "3001", "4000", "4001", "5433"]) {
    assert.throws(() => resolveAiPostingPorts({ NEXELOQ_LOCAL_API_PORT: reserved }), /another local dev server/u);
    assert.throws(() => resolveAiPostingPorts({ NEXELOQ_LOCAL_WEB_PORT: reserved }), /another local dev server/u);
  }
  assert.throws(() => resolveAiPostingPorts({ NEXELOQ_LOCAL_API_PORT: "3500", NEXELOQ_LOCAL_WEB_PORT: "3500" }), /must differ/u);
  assert.throws(() => resolveAiPostingPorts({ NEXELOQ_LOCAL_API_PORT: "80" }), /between 1024 and 65535/u);
  assert.throws(() => resolveAiPostingPorts({ NEXELOQ_LOCAL_WEB_PORT: "abc" }), /between 1024 and 65535/u);
});

test("database must be local and is switched to the isolated database", () => {
  assert.equal(
    isolatedDatabaseUrl("postgresql://u:p@localhost:5433/telegram_system?schema=public"),
    "postgresql://u:p@localhost:5433/telegram_system_ai_posting",
  );
  assert.equal(isolatedDatabaseUrl("postgresql://u:p@127.0.0.1:5433/x", "ai_posting_scratch"), "postgresql://u:p@127.0.0.1:5433/ai_posting_scratch");
  assert.throws(() => localDatabaseTarget("postgresql://u:p@ep-1.neon.tech/neondb"), /local Docker database/u);
  assert.throws(() => localDatabaseTarget("postgresql://u:p@db.railway.internal:5432/railway"), /local Docker database/u);
  assert.throws(() => localDatabaseTarget(undefined), /DATABASE_URL/u);
  for (const shared of ["telegram_system", "postgres", "analytics", "telegram_system_ai_posting_next", "x_prev"]) {
    assert.throws(() => isolatedDatabaseUrl("postgresql://u:p@localhost:5433/x", shared), /ai_posting/u, shared);
  }
  assert.throws(() => isolatedDatabaseUrl("postgresql://u:p@localhost:5433/x", "Bad-Name"), /identifier/u);
});

test("environment disables Telegram traffic, workers and blanks every other env-file secret", () => {
  const fileKeys = {
    DATABASE_URL: "x", INTERNAL_AI_OPENAI_API_KEY: "x", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "t",
    TELEGRAM_API_HASH: "h", DATABASE_URL_PRODUCTION: "p", SMTP_PASSWORD: "s", B2_APP_KEY: "b",
  };
  assert.deepEqual(Object.keys(blankedEnvironment(fileKeys)).sort(), [
    "B2_APP_KEY", "DATABASE_URL_PRODUCTION", "SMTP_PASSWORD", "TELEGRAM_API_HASH", "TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN",
  ]);
  const { api, web } = aiPostingEnvironment({
    ports: { api: 4310, web: 3310 },
    databaseUrl: "postgresql://u:p@localhost:5433/telegram_system_ai_posting",
    openAiKey: "sk-test",
    envFileContents: fileKeys,
    secrets: { jwt: "j", botEncryption: "e" },
  });
  assert.equal(api.TELEGRAM_TRANSPORT_DISABLED, "true");
  assert.equal(api.TELEGRAM_BOT_RUNTIME_ENVIRONMENT, "LOCAL");
  assert.equal(api.CRM_RUNTIME_ENABLED, "false");
  assert.equal(api.INTERNAL_AI_LOCAL_AUTOPILOT, "false");
  assert.equal(api.PORT, "4310");
  assert.equal(api.FRONTEND_URL, "http://localhost:3310");
  assert.equal(api.NEXT_PUBLIC_API_URL, "http://localhost:4310/api");
  assert.equal(web.NEXT_PUBLIC_API_URL, "http://localhost:4310/api");
  for (const key of ["DATABASE_URL_PRODUCTION", "TELEGRAM_API_HASH", "TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN", "SMTP_PASSWORD", "B2_APP_KEY"]) {
    assert.equal(api[key], "", `${key} must be blanked`);
  }
  assert.equal(api.DATABASE_URL, "postgresql://u:p@localhost:5433/telegram_system_ai_posting");
  // Without a TEST bucket, generated images are kept on this machine and served by the local API.
  assert.match(api.LOCAL_OBJECT_STORAGE_DIR, /nexeloq-agents[\\/]ai-posting-media$/u);
  assert.equal(api.LOCAL_OBJECT_STORAGE_PUBLIC_URL, "http://localhost:4310/local-object-storage");
});

test("a TEST bucket replaces local media storage", () => {
  const { api } = aiPostingEnvironment({
    ports: { api: 4310, web: 3310 },
    databaseUrl: "postgresql://u:p@localhost:5433/d",
    testBucket: { B2_KEY_ID: "k", B2_APP_KEY: "a", B2_BUCKET_NAME: "b", B2_ENDPOINT: "https://e" },
    secrets: { jwt: "j", botEncryption: "e" },
  });
  assert.equal(api.LOCAL_OBJECT_STORAGE_DIR, "");
  assert.equal(api.B2_KEY_ID, "k");
});

test("without an AI key generation stays off", () => {
  const { api } = aiPostingEnvironment({ ports: { api: 4310, web: 3310 }, databaseUrl: "postgresql://u:p@localhost:5433/d", secrets: { jwt: "j", botEncryption: "e" } });
  assert.equal(api.INTERNAL_AI_ENABLED, "false");
  assert.equal(api.INTERNAL_AI_OPENAI_API_KEY, "");
});

test("the base environment carries no secrets", () => {
  const base = cleanBaseEnvironment({ PATH: "/bin", HOME: "/h", DATABASE_URL_PRODUCTION: "p", TELEGRAM_API_HASH: "h" });
  assert.deepEqual(base, { PATH: "/bin", HOME: "/h" });
});

test("production B2 keys never pass; a dedicated test bucket maps to B2_* only when complete", () => {
  const fileKeys = { B2_KEY_ID: "id", B2_APP_KEY: "key", B2_BUCKET_NAME: "bucket", B2_ENDPOINT: "https://b2" };
  const common = { ports: { api: 4310, web: 3310 }, databaseUrl: "postgresql://u:p@localhost:5433/d", envFileContents: fileKeys, secrets: { jwt: "j", botEncryption: "e" } };
  const off = aiPostingEnvironment(common).api;
  assert.equal(off.B2_APP_KEY, "");
  assert.deepEqual(localTestBucketEnvironment({ NEXELOQ_LOCAL_B2_KEY_ID: "a", NEXELOQ_LOCAL_B2_APP_KEY: "b" }), {});
  const bucket = localTestBucketEnvironment({ NEXELOQ_LOCAL_B2_KEY_ID: "tid", NEXELOQ_LOCAL_B2_APP_KEY: "tkey", NEXELOQ_LOCAL_B2_BUCKET_NAME: "test-bucket", NEXELOQ_LOCAL_B2_ENDPOINT: "https://t" });
  const on = aiPostingEnvironment({ ...common, testBucket: bucket }).api;
  assert.equal(on.B2_BUCKET_NAME, "test-bucket");
  assert.equal(on.B2_APP_KEY, "tkey");
});

test("every env file the API, Prisma or Next may load is covered by blanking", () => {
  for (const file of [".env", "apps/api/.env", "apps/web/.env.local", "apps/web/.env.development.local"]) assert.ok(ENV_FILE_CANDIDATES.includes(file), file);
});

test("the local secrets survive launcher restarts, so sign-ins and saved connections stay", () => {
  const file = join(mkdtempSync(join(tmpdir(), "nexeloq-secrets-")), "secrets.json");
  const first = persistedLocalSecrets(file);
  const second = persistedLocalSecrets(file);
  assert.equal(second.jwt, first.jwt);
  assert.ok(first.jwt.length >= 32);
  assert.equal(second.botEncryption, first.botEncryption);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).jwt, first.jwt);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("only the LOCAL dev system bot is let through the closed Telegram transport", () => {
  assert.deepEqual(localSystemBotEnvironment({ TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "prod" }), {});
  const system = localSystemBotEnvironment({
    TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: " local-token ", TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME: "dev_bot", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "prod",
  });
  assert.equal(system.TELEGRAM_SYSTEM_BOT_ENVIRONMENT, "LOCAL");
  assert.equal(system.TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN, "local-token");
  const { api } = aiPostingEnvironment({
    ports: { api: 4310, web: 3310 }, databaseUrl: "postgresql://u:p@localhost:5433/x", openAiKey: "k",
    envFileContents: { TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "local-token", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "prod" },
    systemBot: system, secrets: { jwt: "j", botEncryption: "e" },
  });
  assert.equal(api.TELEGRAM_TRANSPORT_DISABLED, "true");
  assert.equal(api.TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN, "local-token");
  assert.equal(api.TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN, "");
  assert.equal(api.TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN, "local-token");
});

test("a secret file readable by others is replaced and a second launcher reads the first one's secret", () => {
  const file = join(mkdtempSync(join(tmpdir(), "nexeloq-secrets-")), "secrets.json");
  writeFileSync(file, JSON.stringify({ jwt: "x".repeat(40) }), { mode: 0o644 });
  chmodSync(file, 0o644);
  const replaced = persistedLocalSecrets(file);
  assert.notEqual(replaced.jwt, "x".repeat(40));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(persistedLocalSecrets(file).jwt, replaced.jwt);
});

test("a LOCAL system bot token that is the production bot never opens the transport", () => {
  assert.deepEqual(
    localSystemBotEnvironment({ TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "123456:AAA", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "123456:BBB" }),
    {},
  );
  assert.equal(
    localSystemBotEnvironment({ TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "777:AAA", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "123456:BBB" }).TELEGRAM_SYSTEM_BOT_ENVIRONMENT,
    "LOCAL",
  );
});

test("a secret that cannot be saved stops the launcher", () => {
  const folder = mkdtempSync(join(tmpdir(), "nexeloq-secrets-"));
  chmodSync(folder, 0o500);
  try {
    assert.throws(() => persistedLocalSecrets(join(folder, "secrets.json")), /Cannot save the local secrets/);
  } finally {
    chmodSync(folder, 0o700);
  }
});

test("the scheduled sync that replaces the database is off in every folder, also with a relative preview home", () => {
  const start = process.cwd();
  const root = mkdtempSync(join(tmpdir(), "nexeloq-preview-"));
  mkdirSync(join(root, "home/worktree"), { recursive: true });
  try {
    for (const folder of [root, join(root, "home/worktree"), tmpdir()]) {
      process.chdir(folder);
      for (const environment of [{}, { NEXELOQ_LOCAL_PREVIEW_HOME: "home" }, { NEXELOQ_LOCAL_PREVIEW_HOME: join(root, "home") }]) {
        assert.equal(scheduledSyncHours(environment), 0, `${folder} ${JSON.stringify(environment)}`);
      }
    }
  } finally {
    process.chdir(start);
  }
});

test("only an explicit positive number of hours turns the scheduled sync on", () => {
  const hours = (value) => scheduledSyncHours({ NEXELOQ_LOCAL_SYNC_HOURS: value });
  assert.deepEqual(["6", " 12 ", "0.5"].map(hours), [6, 12, 0.5]);
  // 1000 hours do not fit a Node timer, which would then fire all the time.
  for (const wrong of ["", " ", "0", "-6", "6h", "six", "NaN", "Infinity", "0x6", "1000"]) assert.equal(hours(wrong), 0, wrong);
});

test("only the owner's stand passes the read-only MTProto accounts on, and the transport stays closed", () => {
  const file = { TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: " 7700000001, @name ,7700000002", TELEGRAM_API_ID: " 123 ", TELEGRAM_API_HASH: "hash" };
  const preview = { NEXELOQ_LOCAL_PREVIEW: "1" };
  const mtproto = localReadonlyMtprotoEnvironment(file, preview);
  assert.deepEqual(mtproto, {
    TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: "7700000001,7700000002", TELEGRAM_API_ID: "123", TELEGRAM_API_HASH: "hash", CRM_RUNTIME_ENABLED: "true",
  });
  for (const [contents, environment] of [
    [{ ...file, TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: "" }, preview],
    [{ ...file, TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: "@name" }, preview],
    [{ TELEGRAM_API_ID: "123", TELEGRAM_API_HASH: "hash" }, preview],
    [file, {}],
    [file, { ...preview, NODE_ENV: "production" }],
    [file, { ...preview, RAILWAY_ENVIRONMENT: "production" }],
  ]) assert.deepEqual(localReadonlyMtprotoEnvironment(contents, environment), {});

  const common = { ports: { api: 4310, web: 3310 }, databaseUrl: "postgresql://u:p@localhost:5433/x", envFileContents: file, secrets: { jwt: "j", botEncryption: "e" } };
  const closed = aiPostingEnvironment(common).api;
  assert.equal(closed.TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS, "");
  assert.equal(closed.TELEGRAM_API_HASH, "");
  assert.equal(closed.CRM_RUNTIME_ENABLED, "false");
  const open = aiPostingEnvironment({ ...common, mtproto }).api;
  assert.equal(open.TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS, "7700000001,7700000002");
  assert.equal(open.CRM_RUNTIME_ENABLED, "true");
  assert.equal(open.TELEGRAM_TRANSPORT_DISABLED, "true");
  assert.equal(open.TELEGRAM_BOT_RUNTIME_ENVIRONMENT, "LOCAL");
});

test("only the owner's stand shows the production system bot, and never gets its token", () => {
  const file = {
    TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID: " workspace-1 ",
    TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME: " system_bot ",
    TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "123456:fixture",
  };
  const preview = { NEXELOQ_LOCAL_PREVIEW: "1" };
  const shownSystemBot = shownSystemBotEnvironment(file, preview);
  assert.deepEqual(shownSystemBot, {
    TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID: "workspace-1", TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME: "system_bot",
  });
  for (const [contents, environment] of [
    [{ ...file, TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID: "" }, preview],
    [{ ...file, TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME: "" }, preview],
    [file, {}],
    [file, { ...preview, NODE_ENV: "production" }],
    [file, { ...preview, RAILWAY_ENVIRONMENT: "production" }],
  ]) assert.deepEqual(shownSystemBotEnvironment(contents, environment), {});

  const common = { ports: { api: 4310, web: 3310 }, databaseUrl: "postgresql://u:p@localhost:5433/x", envFileContents: file, secrets: { jwt: "j", botEncryption: "e" } };
  assert.equal(aiPostingEnvironment(common).api.TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID, "");
  const { api, web } = aiPostingEnvironment({ ...common, shownSystemBot });
  assert.equal(api.TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID, "workspace-1");
  assert.equal(api.TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME, "system_bot");
  assert.equal(api.TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN, "");
  assert.equal(api.TELEGRAM_SYSTEM_BOT_ENVIRONMENT, "");
  assert.equal(api.TELEGRAM_TRANSPORT_DISABLED, "true");
  assert.ok(!JSON.stringify([api, web]).includes("123456:fixture"));
});
