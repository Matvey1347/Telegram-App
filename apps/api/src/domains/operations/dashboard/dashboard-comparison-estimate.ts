import { Prisma } from '@prisma/client';
import type { DashboardComparisonChannelEstimate } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { ComparisonRange } from './dashboard-comparison-period';

type Row = {
  channelId: string;
  observedDays: number;
  joined: number | null;
  left: number | null;
};

/** Scale the sum of the observed days to the whole period (docs/dashboard/CHANNEL_RATING.md). */
export function scaleToPeriod(
  sum: number | null,
  observedDays: number,
  totalDays: number,
) {
  if (sum == null || observedDays <= 0 || totalDays <= 0) return null;
  return Math.round((sum / observedDays) * totalDays);
}

/**
 * Looser inputs for the channel rating: the strict dashboard metrics need
 * every day / exact 24-72h snapshots and are null for sparse history, which
 * dropped most channels from the rating. Never replaces the strict values.
 */
export async function readChannelEstimates(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  dates: ComparisonRange,
  instants: ComparisonRange,
  now: Date,
): Promise<Map<string, DashboardComparisonChannelEstimate>> {
  const result = new Map<string, DashboardComparisonChannelEstimate>();
  if (!channelIds.length) return result;
  const totalDays = Math.floor((+dates.to - +dates.from) / 86_400_000) + 1;
  const ids = Prisma.join(channelIds);
  const [movement, opening, reach] = await Promise.all([
    prisma.$queryRaw<Row[]>(Prisma.sql`
      WITH observed AS (
        SELECT point."telegramChannelId" AS "channelId", point.date,
          MAX(ABS(point.value)) FILTER (WHERE LOWER(point."seriesLabel") = 'joined') AS joined,
          MAX(ABS(point.value)) FILTER (WHERE LOWER(point."seriesLabel") = 'left') AS "left"
        FROM "TelegramChannelStatsPoint" point
        WHERE point."workspaceId" = ${workspaceId}
          AND point."telegramChannelId" IN (${ids})
          AND point.metric = 'followers_graph'
          AND point.date BETWEEN ${dates.from}::date AND ${dates.to}::date
        GROUP BY point."telegramChannelId", point.date
      )
      SELECT "channelId", COUNT(*) FILTER (WHERE "left" IS NOT NULL)::int AS "observedDays",
        SUM(joined)::float8 AS joined, SUM("left")::float8 AS "left"
      FROM observed GROUP BY "channelId"
    `),
    prisma.$queryRaw<{ channelId: string; subscribers: number }[]>(Prisma.sql`
      SELECT DISTINCT ON (sample."telegramChannelId")
        sample."telegramChannelId" AS "channelId", sample."subscribersCount" AS subscribers
      FROM "TelegramChannelAudienceSnapshot" sample
      WHERE sample."workspaceId" = ${workspaceId}
        AND sample."telegramChannelId" IN (${ids})
        AND sample."subscribersCount" IS NOT NULL
        AND sample."collectedAt" BETWEEN ${instants.from}::timestamp - INTERVAL '2 days'
          AND ${instants.from}::timestamp + INTERVAL '2 days'
      ORDER BY sample."telegramChannelId",
        ABS(EXTRACT(EPOCH FROM (sample."collectedAt" - ${instants.from}::timestamp))), sample.id
    `),
    prisma.$queryRaw<{ channelId: string; reach: number }[]>(Prisma.sql`
      SELECT post."telegramChannelId" AS "channelId", AVG(sample."viewsCount")::float8 AS reach
      FROM "TelegramPost" post
      JOIN LATERAL (
        SELECT snap."viewsCount" FROM "TelegramPostMetricSnapshot" snap
        WHERE snap."telegramPostId" = post.id AND snap."viewsCount" IS NOT NULL
          AND snap."collectedAt" BETWEEN post."postDate" + INTERVAL '12 hours'
            AND LEAST(post."postDate" + INTERVAL '120 hours', ${now})
        ORDER BY ABS(EXTRACT(EPOCH FROM (snap."collectedAt" - post."postDate")) - 48*3600), snap.id
        LIMIT 1
      ) sample ON TRUE
      WHERE post."workspaceId" = ${workspaceId} AND post."telegramChannelId" IN (${ids})
        AND post."postDate" BETWEEN ${instants.from} AND ${instants.to}
        AND NOT post."excludeFromAnalytics"
      GROUP BY post."telegramChannelId"
    `),
  ]);
  for (const id of channelIds) {
    const m = movement.find((r) => r.channelId === id);
    const observedDays = m?.observedDays ?? 0;
    result.set(id, {
      startSubscribers:
        opening.find((r) => r.channelId === id)?.subscribers ?? null,
      left: scaleToPeriod(m?.left ?? null, observedDays, totalDays),
      joined: scaleToPeriod(m?.joined ?? null, observedDays, totalDays),
      observedDays,
      totalDays,
      reach: reach.find((r) => r.channelId === id)?.reach ?? null,
    });
  }
  return result;
}
