import { Prisma } from '@prisma/client';
import type { AiUsageFilter } from '@telegram-system/shared';
import {
  COUNTERS,
  TOKENS,
  DAY_MS,
  dimensionFilter,
  utcDay,
  type TotalRow,
  type UsageRange,
} from './ai-usage-read.helpers';
/** A Finance reservation left unsettled this long is an unknown charge, not a zero one. */
const FINANCE_PENDING_MS = 5 * 60_000;
export type UsageAggregateRow = TotalRow & {
  kind: string;
  key: string;
  provider: string | null;
  label?: string | null;
};

/** Local receipts are shown as local. Receipts written before 2026-12-23 marked
 * ordered drafts as TEST; a receipt that belongs to a draft run is manual work. The cube keeps the run only
 * together with a draft number, so planning of those old runs stays under checks there. */
export function postingModeSql(belongsToRun: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`CASE
    WHEN "source" IN ('LOCAL_SYNCED', 'LOCAL_UNSYNCED') AND ("aiPostingMode" IN ('MANUAL', 'AUTOMATIC', 'TEST') OR "aiPostingChannelId" <> '') THEN 'LOCAL'
    WHEN "aiPostingMode" = 'TEST' AND ${belongsToRun} THEN 'MANUAL'
    ELSE COALESCE("aiPostingMode", 'NONE') END`;
}

/** Aggregate the compact daily cube in Postgres, with at most 32 unsettled
 * operations per workspace added to the cube. Never load operation history. */
export function usageAggregateQuery(
  workspaceId: string,
  query: AiUsageFilter,
  range: UsageRange,
  now: Date,
): Prisma.Sql {
  const today = utcDay(now);
  const seven = new Date(today.getTime() - 6 * DAY_MS);
  const thirty = new Date(today.getTime() - 29 * DAY_MS);
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const min = new Date(
    Math.min(range.from.getTime(), thirty.getTime(), month.getTime()),
  );
  const tomorrow = new Date(today.getTime() + DAY_MS);
  const sums = Prisma.join(
    [...COUNTERS, 'knownCost', ...TOKENS].map(
      (key) =>
        Prisma.sql`COALESCE(SUM(${Prisma.raw(`"${key}"`)}), 0) AS ${Prisma.raw(`"${key}"`)}`,
    ),
  );
  const pendingColumns = Prisma.join(
    TOKENS.map(
      (key) =>
        Prisma.sql`COALESCE(${Prisma.raw(`"${key}"`)}, 0)::bigint AS ${Prisma.raw(`"${key}"`)}`,
    ),
  );
  // Finance bot receipts stay in the product-owned journal and join the cube
  // on read, so nothing is copied and one receipt can never be counted twice.
  const finance = !query.category && query.provider !== 'chatgpt' && (!query.scope || query.scope === 'ALL');
  const stalePending = new Date(now.getTime() - FINANCE_PENDING_MS);
  return Prisma.sql`
    WITH cube AS (
      SELECT "day", "category", "provider", "model", "status", "source", "aiPostingChannelId", ${postingModeSql(Prisma.sql`"aiPostingPublicationKey" <> ''`)} AS "aiPostingMode", "requests", "errors", "pricedRequests", "unpricedRequests", "unknownUsageRequests", "knownCost", ${Prisma.join(TOKENS.map((key) => Prisma.raw(`"${key}"`)))}
      FROM "AiUsageDaily" WHERE "workspaceId" = ${workspaceId} AND "day" >= ${min} AND "day" < ${tomorrow} ${dimensionFilter(query)}
      UNION ALL
      SELECT "createdAt"::date, "category", "provider", "model",
        CASE WHEN "deadlineAt" <= ${now} THEN 'UNKNOWN' ELSE 'RUNNING' END, "source", COALESCE("aiPostingChannelId", ''), ${postingModeSql(Prisma.sql`"aiPostingTestRunId" IS NOT NULL`)},
        1, 0, 0, CASE WHEN "deadlineAt" <= ${now} THEN 1 ELSE 0 END,
        CASE WHEN "deadlineAt" <= ${now} THEN 1 ELSE 0 END, 0::decimal, ${pendingColumns}
      FROM "AiOperation" WHERE "workspaceId" = ${workspaceId} AND "status" = 'RUNNING'
        AND "createdAt" >= ${min} AND "createdAt" < ${tomorrow} ${dimensionFilter(query)}
      ${finance ? financeReceipts(workspaceId, query, min, tomorrow, stalePending) : Prisma.empty}
    ), filtered AS (SELECT * FROM cube WHERE TRUE ${query.status ? Prisma.sql`AND "status" = ${query.status}` : Prisma.empty}),
    selected AS (
      SELECT *, CASE WHEN "category" = 'FINANCE_BOT' THEN 'FINANCE_BOT'
        WHEN "aiPostingChannelId" <> '' OR starts_with("category", 'TELEGRAM_POSTING_')
        THEN 'CHANNELS' ELSE 'OTHER' END AS product,
        CASE WHEN "aiPostingMode" IN ('MANUAL', 'AUTOMATIC', 'TEST', 'LOCAL') THEN "aiPostingMode" ELSE 'OTHER' END AS mode
      FROM filtered WHERE "day" >= ${range.from} AND "day" < ${range.end}
    ),
    posting AS (
      SELECT "aiPostingChannelId", mode, ${sums}
      FROM selected WHERE product = 'CHANNELS'
      GROUP BY GROUPING SETS ((mode), ("aiPostingChannelId", mode))
    )

    SELECT 'summary' AS "kind", p.name AS "key", NULL::text AS "provider", ${sums}, NULL::text AS "label"
    FROM (VALUES ('today', ${today}::date, ${tomorrow}::date), ('sevenDays', ${seven}::date, ${tomorrow}::date),
      ('thirtyDays', ${thirty}::date, ${tomorrow}::date), ('month', ${month}::date, ${tomorrow}::date),
      ('selected', ${range.from}::date, ${range.end}::date)) p(name, start, stop)
    LEFT JOIN filtered f ON f."day" >= p.start AND f."day" < p.stop GROUP BY p.name
    UNION ALL SELECT 'timeline', TO_CHAR("day", 'YYYY-MM-DD'), NULL::text, ${sums}, NULL::text FROM selected GROUP BY "day"
    UNION ALL SELECT 'feature', "category", NULL::text, ${sums}, NULL::text FROM selected GROUP BY "category"
    UNION ALL SELECT 'model', "model", "provider", ${sums}, NULL::text FROM selected GROUP BY "model", "provider"
    UNION ALL SELECT 'provider', "provider", NULL, ${sums}, NULL FROM selected GROUP BY "provider"
    UNION ALL SELECT 'product', product, NULL, ${sums}, NULL FROM selected GROUP BY product
    UNION ALL SELECT 'execution', CASE WHEN "source" IN ('LOCAL_SYNCED', 'LOCAL_UNSYNCED')
      THEN 'LOCAL' ELSE 'PRODUCTION' END, NULL, ${sums}, NULL FROM selected GROUP BY 2
    UNION ALL SELECT CASE WHEN p."aiPostingChannelId" IS NULL THEN 'postingMode' ELSE 'posting' END,
      COALESCE(p."aiPostingChannelId", ''), p.mode,
      ${Prisma.join([...COUNTERS, 'knownCost', ...TOKENS].map((key) => Prisma.raw(`p."${key}"`)))},
      c.title
      FROM posting p LEFT JOIN "TelegramChannel" c ON c."workspaceId" = ${workspaceId} AND c.id = p."aiPostingChannelId"
      WHERE p."aiPostingChannelId" IS DISTINCT FROM ''`;
}

/** Consumer Finance receipts shaped as cube rows. A missing cost stays unpriced. */
function financeReceipts(
  workspaceId: string,
  query: AiUsageFilter,
  from: Date,
  to: Date,
  stalePending: Date,
): Prisma.Sql {
  // A reservation rejected before the provider call is only marked FAILED: it
  // keeps the zero latency and empty pricing it was created with, and cost nothing.
  const sent = Prisma.sql`f."status" <> 'PENDING' AND NOT (f."status" = 'FAILED' AND f."latencyMs" = 0 AND f."pricingVersion" IS NULL)`;
  const stale = Prisma.sql`f."status" = 'PENDING' AND f."createdAt" <= ${stalePending}`;
  return Prisma.sql`
      UNION ALL
      SELECT f."createdAt"::date, 'FINANCE_BOT', 'openai', f."model",
        CASE WHEN f."status" = 'SUCCEEDED' THEN 'SUCCEEDED' WHEN f."status" <> 'PENDING' THEN 'FAILED'
          WHEN ${stale} THEN 'UNKNOWN' ELSE 'RUNNING' END,
        CASE WHEN r."environment" = 'LOCAL' THEN 'LOCAL_SYNCED' ELSE 'PRODUCTION' END, '', 'NONE',
        1, (f."status" NOT IN ('SUCCEEDED', 'PENDING'))::int,
        (f."estimatedCostMicros" IS NOT NULL)::int,
        ((${sent} AND f."estimatedCostMicros" IS NULL) OR (${stale}))::int,
        ((${sent} AND (f."inputTokens" IS NULL OR f."outputTokens" IS NULL)) OR (${stale}))::int,
        COALESCE(f."estimatedCostMicros", 0)::decimal / 1000000,
        COALESCE(f."inputTokens", 0)::bigint, COALESCE(f."outputTokens", 0)::bigint,
        COALESCE(f."cachedInputTokens", 0)::bigint, 0::bigint, 0::bigint,
        COALESCE(f."inputTokens", 0)::bigint + COALESCE(f."outputTokens", 0)::bigint
      FROM "FinanceAiUsage" f
      LEFT JOIN "TelegramBotRuntimeInstance" r ON r.id = f."runtimeInstanceId" AND r."workspaceId" = ${workspaceId}
      WHERE f.provider = 'OPENAI'
        AND (f."workspaceId" = ${workspaceId} OR (
          f."workspaceId" IS NULL AND EXISTS (
            SELECT 1 FROM "FinanceProfile" profile
            JOIN "TelegramBotIntegration" bot ON bot.id = profile."botIntegrationId"
            WHERE profile.id = f."profileId" AND bot."workspaceId" = ${workspaceId}
              AND (f."botIntegrationId" IS NULL OR f."botIntegrationId" = bot.id)
          )
        ))
        AND f."createdAt" >= ${from} AND f."createdAt" < ${to}
        ${query.model ? Prisma.sql`AND f."model" = ${query.model}` : Prisma.empty}`;
}
