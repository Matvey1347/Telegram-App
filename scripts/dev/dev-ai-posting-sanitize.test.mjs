import assert from "node:assert/strict";
import test from "node:test";
import {
  EPHEMERAL_CREDENTIAL_TABLES,
  REDACT_SQL,
  VERIFY_SQL,
  aiLimitStatements,
  buildResidueCheckSql,
  buildSanitizeSql,
  isSecretColumn,
  parseColumns,
} from "./dev-ai-posting-sanitize.mjs";

const columns = parseColumns(`TelegramBotRuntimeInstance|botTokenEncrypted|text|NO
TelegramBotRuntimeInstance|webhookUrl|text|YES
TelegramUserAccountIntegration|sessionEncrypted|text|YES
TelegramUserAccountIntegration|apiHashEncrypted|text|NO
FinanceAiProviderConfig|apiKeyEncrypted|text|YES
User|passwordHash|text|NO
AiUsageEvent|inputTokens|integer|YES
GreeterJoinRequest|testSessionId|text|YES
GreeterJoinRequest|callbackToken|text|NO
TelegramPost|text|text|YES
Foo|rawToken|jsonb|NO`);

test("secret columns are detected by name and type, numbers and benign columns are not", () => {
  const secret = columns.filter(isSecretColumn).map((c) => `${c.table}.${c.column}`);
  assert.deepEqual(secret, [
    "TelegramBotRuntimeInstance.botTokenEncrypted",
    "TelegramBotRuntimeInstance.webhookUrl",
    "TelegramUserAccountIntegration.sessionEncrypted",
    "TelegramUserAccountIntegration.apiHashEncrypted",
    "FinanceAiProviderConfig.apiKeyEncrypted",
    "GreeterJoinRequest.callbackToken",
    "Foo.rawToken",
  ]);
});

test("sanitizing neutralizes nullable and NOT NULL secrets in one transaction", () => {
  const sql = buildSanitizeSql(columns);
  assert.match(sql, /^BEGIN;/u);
  assert.match(sql, /COMMIT;\n$/u);
  assert.match(sql, /UPDATE "TelegramBotRuntimeInstance" SET "botTokenEncrypted" = 'sanitized-' \|\| md5\(random\(\)::text \|\| ctid::text\), "webhookUrl" = NULL;/u);
  assert.match(sql, /UPDATE "TelegramUserAccountIntegration" SET "sessionEncrypted" = NULL, "apiHashEncrypted" = 'sanitized-/u);
  assert.match(sql, /"rawToken" = '\{\}'::jsonb/u);
  assert.doesNotMatch(sql, /testSessionId/u);
  assert.doesNotMatch(sql, /inputTokens/u);
  for (const table of EPHEMERAL_CREDENTIAL_TABLES) assert.match(sql, new RegExp(`DELETE FROM public\\."${table}"`, "u"));
  assert.match(sql, /"mtprotoPublishingEnabled" = false/u);
  assert.match(sql, /"webhookStatus" = 'NOT_CONFIGURED'/u);
});

test("rows with a short NOT NULL token are deleted before the generic placeholder can overflow it", () => {
  const sql = buildSanitizeSql(parseColumns("AiSubscriptionLease|token|character varying|NO"));
  const removed = sql.indexOf('DELETE FROM public."AiSubscriptionLease"');
  assert.ok(removed > 0 && removed < sql.indexOf('UPDATE "AiSubscriptionLease"'));
});

test("login hashes are copied as they are, in sanitizing and in the residue check", () => {
  assert.doesNotMatch(buildSanitizeSql(columns), /passwordHash/u);
  assert.doesNotMatch(buildResidueCheckSql(columns), /passwordHash/u);
});

test("AI usage is capped and limited to posting categories, autopilot is off", () => {
  const sql = aiLimitStatements().join("\n");
  assert.match(sql, /INSERT INTO "AiWorkspaceConfig"/u);
  assert.match(sql, /INSERT INTO "AiCategoryConfig"[\s\S]*LIKE 'TELEGRAM_POSTING_%'/u);
  assert.match(sql, /"aiPostingUnlimited" = false/u);
  assert.match(sql, /"enabled" = \("category" LIKE 'TELEGRAM_POSTING_%'\)/u);
  assert.match(sql, /LEAST\(COALESCE\("monthlyBudget", 10\), 10\)/u);
  assert.match(sql, /"autopilotEnabled" = false/u);
  assert.match(sql, /UPDATE "AiBudgetPeriod" SET "spent" = 0/u);
});

test("redaction also covers secret-named JSON values and URL credentials, and verification checks them", () => {
  for (const sql of [REDACT_SQL, VERIFY_SQL]) {
    assert.match(sql, /password\|passwd\|api\[_\.-\]\?key/u);
    assert.match(sql, /\[A-Za-z0-9_\.\$-\]\*\(token/u);
    assert.match(sql, /\(\[\^"\\\\\]\|\\\\\.\)\+/u);
    assert.match(sql, /\(:\/\/\)\[\^\/\[:space:\]:@"\]\+:/u);
  }
  assert.match(REDACT_SQL, /\\1"\[redacted-credential\]"/u);
});

test("verification reports column names only and covers leftover secrets", () => {
  assert.match(VERIFY_SQL, /RAISE EXCEPTION 'credential-like values remain in: %', found/u);
  const residue = buildResidueCheckSql(columns);
  assert.match(residue, /"botTokenEncrypted" NOT LIKE 'sanitized-%'/u);
  assert.match(residue, /"sessionEncrypted" IS NOT NULL/u);
});
