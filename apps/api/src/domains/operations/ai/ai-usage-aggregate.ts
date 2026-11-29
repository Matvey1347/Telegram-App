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
export type UsageAggregateRow = TotalRow & {
  kind: string;
  key: string;
  provider: string | null;
  label?: string | null;
};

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
  const finance = !query.category && (!query.scope || query.scope === 'ALL')
    && (!query.provider || query.provider === 'openai')
    && (!query.status || query.status === 'SUCCEEDED' || query.status === 'FAILED');
  return Prisma.sql`
    WITH cube AS (
      SELECT "day", "category", "provider", "model", "status", "source", "aiPostingChannelId", "aiPostingMode", "requests", "errors", "pricedRequests", "unpricedRequests", "unknownUsageRequests", "knownCost", ${Prisma.join(TOKENS.map((key) => Prisma.raw(`"${key}"`)))}
      FROM "AiUsageDaily" WHERE "workspaceId" = ${workspaceId} AND "day" >= ${min} AND "day" < ${tomorrow} ${dimensionFilter(query)}
      UNION ALL
      SELECT "createdAt"::date, "category", "provider", "model",
        CASE WHEN "deadlineAt" <= ${now} THEN 'UNKNOWN' ELSE 'RUNNING' END, "source", COALESCE("aiPostingChannelId", ''), COALESCE("aiPostingMode", 'NONE'),
        1, 0, 0, CASE WHEN "deadlineAt" <= ${now} THEN 1 ELSE 0 END,
        CASE WHEN "deadlineAt" <= ${now} THEN 1 ELSE 0 END, 0::decimal, ${pendingColumns}
      FROM "AiOperation" WHERE "workspaceId" = ${workspaceId} AND "status" = 'RUNNING'
        AND "createdAt" >= ${min} AND "createdAt" < ${tomorrow} ${dimensionFilter(query)}
    ), filtered AS (SELECT * FROM cube WHERE TRUE ${query.status ? Prisma.sql`AND "status" = ${query.status}` : Prisma.empty}),
    selected AS (SELECT * FROM filtered WHERE "day" >= ${range.from} AND "day" < ${range.end}),
    posting AS (
      SELECT "aiPostingChannelId", "aiPostingMode", ${sums}
      FROM selected WHERE "aiPostingChannelId" <> ''
      GROUP BY "aiPostingChannelId", "aiPostingMode"
    )

    SELECT 'summary' AS "kind", p.name AS "key", NULL::text AS "provider", ${sums}, NULL::text AS "label"
    FROM (VALUES ('today', ${today}::date, ${tomorrow}::date), ('sevenDays', ${seven}::date, ${tomorrow}::date),
      ('thirtyDays', ${thirty}::date, ${tomorrow}::date), ('month', ${month}::date, ${tomorrow}::date),
      ('selected', ${range.from}::date, ${range.end}::date)) p(name, start, stop)
    LEFT JOIN filtered f ON f."day" >= p.start AND f."day" < p.stop GROUP BY p.name
    UNION ALL SELECT 'timeline', TO_CHAR("day", 'YYYY-MM-DD'), NULL::text, ${sums}, NULL::text FROM selected GROUP BY "day"
    UNION ALL SELECT 'feature', "category", NULL::text, ${sums}, NULL::text FROM selected GROUP BY "category"
    UNION ALL SELECT 'model', "model", "provider", ${sums}, NULL::text FROM selected GROUP BY "model", "provider"
    UNION ALL SELECT 'product', CASE WHEN "aiPostingChannelId" <> '' OR category LIKE 'TELEGRAM_POSTING_%'
      THEN 'CHANNELS' ELSE 'OTHER' END, NULL, ${sums}, NULL FROM selected GROUP BY 2
    UNION ALL SELECT 'execution', CASE WHEN "source" IN ('LOCAL_SYNCED', 'LOCAL_UNSYNCED')
      THEN 'LOCAL' ELSE 'PRODUCTION' END, NULL, ${sums}, NULL FROM selected GROUP BY 2
    UNION ALL SELECT 'posting', p."aiPostingChannelId", p."aiPostingMode",
      ${Prisma.join([...COUNTERS, 'knownCost', ...TOKENS].map((key) => Prisma.raw(`p."${key}"`)))},
      c.title
      FROM posting p LEFT JOIN "TelegramChannel" c ON c."workspaceId" = ${workspaceId} AND c.id = p."aiPostingChannelId"
    ${finance ? Prisma.sql`
    UNION ALL SELECT 'product', 'FINANCE_BOT', NULL, ${sums}, NULL FROM (
      SELECT 1 AS requests, ("status" <> 'SUCCEEDED')::int AS errors,
        ("estimatedCostMicros" IS NOT NULL)::int AS "pricedRequests",
        ("estimatedCostMicros" IS NULL)::int AS "unpricedRequests",
        ("estimatedCostMicros" IS NULL)::int AS "unknownUsageRequests",
        "estimatedCostMicros"::numeric / 1000000 AS "knownCost",
        COALESCE("inputTokens", 0)::bigint AS "inputTokens",
        COALESCE("outputTokens", 0)::bigint AS "outputTokens",
        COALESCE("cachedInputTokens", 0)::bigint AS "cachedInputTokens",
        0::bigint AS "cacheWriteTokens", 0::bigint AS "reasoningTokens",
        COALESCE("inputTokens", 0)::bigint + COALESCE("outputTokens", 0)::bigint AS "totalTokens"
      FROM "FinanceAiUsage" f WHERE provider = 'OPENAI'
        AND (f."workspaceId" = ${workspaceId} OR (
          f."workspaceId" IS NULL AND EXISTS (
            SELECT 1 FROM "FinanceProfile" profile
            JOIN "TelegramBotIntegration" bot ON bot.id = profile."botIntegrationId"
            WHERE profile.id = f."profileId" AND bot."workspaceId" = ${workspaceId}
              AND (f."botIntegrationId" IS NULL OR f."botIntegrationId" = bot.id)
          )
        ))
        AND "createdAt" >= ${range.from} AND "createdAt" < ${range.end} AND "status" <> 'PENDING'
        ${query.model ? Prisma.sql`AND model = ${query.model}` : Prisma.empty}
        ${query.status === 'SUCCEEDED' ? Prisma.sql`AND "status" = 'SUCCEEDED'` : query.status === 'FAILED' ? Prisma.sql`AND "status" <> 'SUCCEEDED'` : Prisma.empty}
    ) finance HAVING COUNT(*) > 0` : Prisma.empty}`;
}
