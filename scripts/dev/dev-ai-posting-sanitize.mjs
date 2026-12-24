/**
 * Sanitizing a production snapshot for the local AI-posting environment.
 *
 * The snapshot is the only place production rows enter the developer machine,
 * so everything that could act as a credential or reach a real Telegram chat is
 * removed here, before the copy ever becomes the live local database:
 * bot tokens, MTProto sessions, Telegram app hashes, AI/billing API keys,
 * webhook URLs and secrets, push subscriptions, one-time login tokens.
 * Passwords are replaced by one local dev password.
 */

/** Column names that hold, or can hold, a credential. Matching is by name and type. */
export const SECRET_COLUMN_PATTERN =
  /(token|secret|password|passwd|session|api.?key|encrypted|authtag|(^|[a-z])iv$|webhook|credential|private|passcode|^auth$|p256dh|^endpoint$|otp|signature|cipher|code.?hash)/iu;

const SECRET_COLUMN_TYPES = new Set(["text", "character varying", "bytea", "json", "jsonb", "ARRAY"]);

/** Matches the pattern but is not a credential (verified against the schema). */
export const BENIGN_COLUMNS = new Set([
  // Login hashes are copied as they are, so every user signs in locally with the production password.
  "User.passwordHash",
  "GreeterJoinRequest.testSessionId",
  "ApplicationLog.endpoint",
  "TelegramAdSalePayment.reversalTransactionId",
]);

/** Rows that only exist to authenticate or notify a real client: dropped entirely. */
export const EPHEMERAL_CREDENTIAL_TABLES = [
  "PasswordResetToken",
  "OperationsPushSubscription",
  "FinanceBrowserLoginChallenge",
  "SystemBotLinkToken",
  // Leases of running AI subscription calls; the random placeholder does not fit their VARCHAR(36) token.
  "AiSubscriptionLease",
];

/** Tables whose rows are logs of real traffic (raw Telegram updates, run history): data is not copied. */
export const EXCLUDED_DATA_TABLES = [
  "ScheduledTaskRun",
  "ApplicationLog",
  "TelegramBotUpdateLog",
  "TelegramSystemBotUpdateLog",
];

/** Local AI spend ceiling per workspace (USD) and the only categories the local copy may use. */
export const LOCAL_AI_CAPS = { dailyBudget: 2, monthlyBudget: 10, maxRequestCost: 0.5 };
export const LOCAL_AI_CATEGORY_PREFIX = "TELEGRAM_POSTING_";

const quote = (identifier) => `"${String(identifier).replaceAll('"', '""')}"`;

export const SECRET_COLUMNS_QUERY = `SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns c
JOIN information_schema.tables t USING (table_schema, table_name)
WHERE table_schema = 'public' AND t.table_type = 'BASE TABLE'
ORDER BY table_name, ordinal_position`;

export function isSecretColumn({ table, column, dataType }) {
  return (
    SECRET_COLUMN_TYPES.has(dataType) &&
    SECRET_COLUMN_PATTERN.test(column) &&
    !BENIGN_COLUMNS.has(`${table}.${column}`)
  );
}

/** Parses `psql -tA -F'|'` output of SECRET_COLUMNS_QUERY. */
export function parseColumns(output) {
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [table, column, dataType, nullable] = line.split("|");
      return { table, column, dataType, nullable: nullable === "YES" };
    });
}

function neutralValue({ dataType, nullable }) {
  if (nullable) return "NULL";
  if (dataType === "bytea") return "'\\x'::bytea";
  if (dataType === "jsonb") return "'{}'::jsonb";
  if (dataType === "json") return "'{}'::json";
  if (dataType === "ARRAY") return "'{}'";
  // Unique and non-empty, so NOT NULL and UNIQUE constraints keep holding.
  return "'sanitized-' || md5(random()::text || ctid::text)";
}

/** All sanitizing statements that do not depend on column metadata. */
export function explicitStatements() {
  const guarded = (table, statement) =>
    `DO $$ BEGIN IF to_regclass('public.${quote(table)}') IS NOT NULL THEN ${statement}; END IF; END $$;`;
  return [
    ...EPHEMERAL_CREDENTIAL_TABLES.map((table) => guarded(table, `DELETE FROM public.${quote(table)}`)),
    guarded("TelegramBotRuntimeInstance", `UPDATE public."TelegramBotRuntimeInstance" SET "runtimeStatus" = 'DISABLED', "webhookStatus" = 'NOT_CONFIGURED'`),
    guarded("TelegramBotIntegration", `UPDATE public."TelegramBotIntegration" SET "isActive" = false`),
    guarded(
      "TelegramUserAccountIntegration",
      `UPDATE public."TelegramUserAccountIntegration" SET "status" = 'disabled', "isActive" = false, "crmSyncEnabled" = false, "crmSendEnabled" = false, "mtprotoPublishingEnabled" = false`,
    ),
  ];
}

export function aiLimitStatements(caps = LOCAL_AI_CAPS) {
  return [
    // Workspaces without AI rows in production still get working (capped) posting configuration.
    `INSERT INTO "AiWorkspaceConfig" ("workspaceId", "enabled", "updatedAt")
       SELECT w."id", true, now() FROM "Workspace" w
       WHERE NOT EXISTS (SELECT 1 FROM "AiWorkspaceConfig" c WHERE c."workspaceId" = w."id")`,
    `INSERT INTO "AiCategoryConfig" ("id", "workspaceId", "category", "modelId", "enabled", "maxInputTokens", "maxOutputTokens", "timeoutMs", "concurrencyLimit", "updatedAt")
       SELECT 'local-' || md5(random()::text || w."id" || t."category"), w."id", t."category", t."modelId", true, t."maxInputTokens", t."maxOutputTokens", t."timeoutMs", t."concurrencyLimit", now()
       FROM "Workspace" w
       CROSS JOIN (SELECT DISTINCT ON ("category") "category", "modelId", "maxInputTokens", "maxOutputTokens", "timeoutMs", "concurrencyLimit"
                   FROM "AiCategoryConfig" WHERE "category" LIKE '${LOCAL_AI_CATEGORY_PREFIX}%' ORDER BY "category", "updatedAt" DESC) t
       WHERE NOT EXISTS (SELECT 1 FROM "AiCategoryConfig" c WHERE c."workspaceId" = w."id" AND c."category" = t."category")`,
    `UPDATE "AiBudgetPeriod" SET "spent" = 0, "reserved" = 0`,
    `UPDATE "AiWorkspaceConfig" SET "enabled" = true, "automaticEnabled" = false, "aiPostingUnlimited" = false,
       "dailyBudget" = LEAST(COALESCE("dailyBudget", ${caps.dailyBudget}), ${caps.dailyBudget}),
       "monthlyBudget" = LEAST(COALESCE("monthlyBudget", ${caps.monthlyBudget}), ${caps.monthlyBudget}),
       "maxRequestCost" = LEAST(COALESCE("maxRequestCost", ${caps.maxRequestCost}), ${caps.maxRequestCost})`,
    `UPDATE "AiCategoryConfig" SET "automaticEnabled" = false,
       "enabled" = ("category" LIKE '${LOCAL_AI_CATEGORY_PREFIX}%'),
       "dailyBudget" = LEAST(COALESCE("dailyBudget", ${caps.dailyBudget}), ${caps.dailyBudget}),
       "monthlyBudget" = LEAST(COALESCE("monthlyBudget", ${caps.monthlyBudget}), ${caps.monthlyBudget}),
       "maxRequestCost" = LEAST(COALESCE("maxRequestCost", ${caps.maxRequestCost}), ${caps.maxRequestCost})`,
    `UPDATE "TelegramAiPostingSettings" SET "autopilotEnabled" = false, "autopilotNextRunAt" = NULL, "autopilotLeaseOwner" = NULL, "autopilotLeaseExpiresAt" = NULL`,
  ];
}

/** One transaction: everything below commits together or not at all. */
export function buildSanitizeSql(columns, { caps = LOCAL_AI_CAPS } = {}) {
  const secrets = columns.filter(isSecretColumn);
  const byTable = new Map();
  for (const column of secrets) byTable.set(column.table, [...(byTable.get(column.table) ?? []), column]);
  const generic = [...byTable].map(
    ([table, list]) =>
      `UPDATE ${quote(table)} SET ${list.map((c) => `${quote(c.column)} = ${neutralValue(c)}`).join(", ")}`,
  );
  const statements = [
    ...explicitStatements(),
    ...generic.map((statement) => `${statement};`),
    ...aiLimitStatements(caps).map((statement) => `${statement};`),
  ];
  return `BEGIN;\n${statements.join("\n")}\nCOMMIT;\n`;
}

/** Credential shapes that can hide in free text and JSON (chat messages, post media, settings). */
const CREDENTIAL_PATTERNS = [
  "(?<![0-9])[0-9]{8,10}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])",
  "(?<![A-Za-z0-9])sk-(proj-|svcacct-|admin-)[A-Za-z0-9_-]{20,}",
  "(?<![A-Za-z0-9])sk-[A-Za-z0-9]{40,}",
];
const CREDENTIAL_REGEX = CREDENTIAL_PATTERNS.join("|");

const TEXT_LIKE_COLUMNS = `
    SELECT c.table_name AS t, c.column_name AS col, c.data_type AS type
    FROM information_schema.columns c
    JOIN information_schema.tables tb USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND tb.table_type = 'BASE TABLE'
      AND c.data_type IN ('text', 'character varying', 'json', 'jsonb')`;

/** JSON/text `"…token|secret|password|apiKey…": "value"` pairs: the value is replaced, the JSON stays valid. */
const KEY_VALUE_KEYS = "token|secret|password|passwd|api[_.-]?key|authorization|credential|private[_.-]?key|session";
const KEY_NAME = `"[A-Za-z0-9_.$-]*(${KEY_VALUE_KEYS})[A-Za-z0-9_.$-]*"[[:space:]]*:[[:space:]]*`;
const JSON_STRING = `"(([^"\\\\]|\\\\.)+)"`;
const KEY_VALUE_REGEX = `(${KEY_NAME})${JSON_STRING}`;
const KEY_VALUE_UNREDACTED = `(${KEY_NAME})"(?!\\[redacted-credential\\]")(([^"\\\\]|\\\\.)+)"`;
/** `scheme://user:password@host`. */
const URL_CREDENTIALS_REGEX = `(://)[^/[:space:]:@"]+:[^/[:space:]@"]+@`;

/**
 * Replaces credential-shaped substrings anywhere in text/JSON columns by a
 * marker: bot tokens and AI keys, secret-named JSON values, URL credentials.
 */
export const REDACT_SQL = `
DO $$
DECLARE hit record;
BEGIN
  FOR hit IN ${TEXT_LIKE_COLUMNS}
  LOOP
    EXECUTE format(
      'UPDATE %I SET %I = regexp_replace(%I::text, %L, %L, %L)%s WHERE %I::text ~ %L',
      hit.t, hit.col, hit.col, '${CREDENTIAL_REGEX}', '[redacted-credential]', 'g',
      CASE hit.type WHEN 'jsonb' THEN '::jsonb' WHEN 'json' THEN '::json' ELSE '' END,
      hit.col, '${CREDENTIAL_REGEX}'
    );
    EXECUTE format(
      'UPDATE %I SET %I = regexp_replace(%I::text, %L, %L, %L)%s WHERE %I::text ~* %L',
      hit.t, hit.col, hit.col, '${KEY_VALUE_REGEX}', '\\1"[redacted-credential]"', 'gi',
      CASE hit.type WHEN 'jsonb' THEN '::jsonb' WHEN 'json' THEN '::json' ELSE '' END,
      hit.col, '${KEY_VALUE_REGEX}'
    );
    EXECUTE format(
      'UPDATE %I SET %I = regexp_replace(%I::text, %L, %L, %L)%s WHERE %I::text ~ %L',
      hit.t, hit.col, hit.col, '${URL_CREDENTIALS_REGEX}', '\\1[redacted]@', 'g',
      CASE hit.type WHEN 'jsonb' THEN '::jsonb' WHEN 'json' THEN '::json' ELSE '' END,
      hit.col, '${URL_CREDENTIALS_REGEX}'
    );
  END LOOP;
END $$;
`;

/**
 * Fails (with table.column names only, never values) when the sanitized copy
 * still contains a bot token, an OpenAI-style key, a secret-named JSON value or
 * URL credentials anywhere in a text/JSON column.
 */
export const VERIFY_SQL = `
DO $$
DECLARE
  hit record;
  one integer;
  found text := '';
BEGIN
  FOR hit IN ${TEXT_LIKE_COLUMNS}
  LOOP
    one := NULL;
    EXECUTE format(
      'SELECT 1 FROM %I WHERE %I::text ~ %L OR %I::text ~* %L OR %I::text ~ %L LIMIT 1',
      hit.t, hit.col, '${CREDENTIAL_REGEX}', hit.col, '${KEY_VALUE_UNREDACTED}', hit.col, '${URL_CREDENTIALS_REGEX}'
    ) INTO one;
    IF one IS NOT NULL THEN found := found || hit.t || '.' || hit.col || ' '; END IF;
  END LOOP;
  IF found <> '' THEN RAISE EXCEPTION 'credential-like values remain in: %', found; END IF;
END $$;
`;

/** Remaining non-neutral values in secret columns (after sanitizing), as one DO block. */
export function buildResidueCheckSql(columns) {
  const checks = columns.filter((c) => isSecretColumn(c)).map((c) => {
    const test = c.nullable
      ? `${quote(c.column)} IS NOT NULL`
      : c.dataType === "bytea"
        ? `${quote(c.column)} <> '\\x'::bytea`
        : c.dataType === "ARRAY"
          ? `cardinality(${quote(c.column)}) > 0`
          : c.dataType.startsWith("json")
            ? `${quote(c.column)}::text <> '{}'`
            : `${quote(c.column)} NOT LIKE 'sanitized-%'`;
    return `IF EXISTS (SELECT 1 FROM ${quote(c.table)} WHERE ${test}) THEN found := found || '${c.table}.${c.column} '; END IF;`;
  });
  return `DO $$ DECLARE found text := ''; BEGIN\n${checks.join("\n")}\nIF found <> '' THEN RAISE EXCEPTION 'unsanitized secret columns: %', found; END IF; END $$;\n`;
}
