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
  passwordStatement,
} from "./dev-ai-posting-sanitize.mjs";

const HASH = `$2b$10$${"a".repeat(53)}`;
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
    "User.passwordHash",
    "GreeterJoinRequest.callbackToken",
    "Foo.rawToken",
  ]);
});

test("sanitizing neutralizes nullable and NOT NULL secrets in one transaction", () => {
  const sql = buildSanitizeSql(columns, { passwordHash: HASH });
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
  assert.ok(sql.includes(`UPDATE "User" SET "passwordHash" = '${HASH}'`));
});

test("the password statement only accepts a bcrypt hash", () => {
  assert.throws(() => passwordStatement("not-a-hash'; --"), /bcrypt/u);
  assert.equal(passwordStatement(HASH), `UPDATE "User" SET "passwordHash" = '${HASH}'`);
});

test("AI usage is capped and limited to posting categories, autopilot is off", () => {
  const sql = aiLimitStatements().join("\n");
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
  assert.ok(!residue.includes("User.passwordHash"));
});
