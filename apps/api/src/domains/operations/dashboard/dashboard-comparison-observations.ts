import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  completedComparisonEnd,
  type ComparisonRange,
} from './dashboard-comparison-period';

export type AudienceMovement = {
  channelId: string;
  joined: number | null;
  left: number | null;
};
export type ReachObservation = {
  channelId: string;
  hours: number;
  sum: number;
  count: number;
};

export async function readAudienceMovement(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  range: ComparisonRange,
  now: Date,
) {
  if (!channelIds.length) return [];
  // Native Telegram follower graph separates actual departures from joins, so
  // approval of a batch of pending requests cannot turn losses into growth.
  const end = completedComparisonEnd(range, now);
  if (range.from > end) return [];
  return prisma.$queryRaw<AudienceMovement[]>(Prisma.sql`
    WITH observed AS (
      SELECT point."telegramChannelId" AS "channelId", point.date,
        MAX(ABS(point.value)) FILTER (WHERE LOWER(point."seriesLabel") = 'joined') AS joined,
        MAX(ABS(point.value)) FILTER (WHERE LOWER(point."seriesLabel") = 'left') AS "left"
      FROM "TelegramChannelStatsPoint" point
      WHERE point."workspaceId" = ${workspaceId}
        AND point."telegramChannelId" IN (${Prisma.join(channelIds)})
        AND point.metric = 'followers_graph'
        AND point.date BETWEEN ${range.from}::date AND ${end}::date
      GROUP BY point."telegramChannelId", point.date
    )
    SELECT observed."channelId",
      CASE WHEN COUNT(observed.joined) = (${end}::date - ${range.from}::date + 1)
        THEN SUM(joined)::float8 END AS joined,
      CASE WHEN COUNT(observed."left") = (${end}::date - ${range.from}::date + 1)
        THEN SUM(observed."left")::float8 END AS "left"
    FROM observed JOIN "TelegramChannel" channel ON channel.id = observed."channelId"
      AND channel."workspaceId" = ${workspaceId}
    GROUP BY observed."channelId"
  `);
}

export async function readReachObservations(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  range: ComparisonRange,
  now: Date,
) {
  if (!channelIds.length) return [];
  // The nearest genuine age-window snapshot per published post. Never use
  // present-day lifetime views as a historical 24/48/72 hour observation.
  return prisma.$queryRaw<ReachObservation[]>(Prisma.sql`
    SELECT post."telegramChannelId" AS "channelId", age.hours,
      SUM(sample."viewsCount")::float8 AS sum, COUNT(*)::int AS count
    FROM "TelegramPost" post
    CROSS JOIN (VALUES (24,2),(48,4),(72,6)) AS age(hours,tolerance)
    JOIN LATERAL (
      SELECT snap."viewsCount" FROM "TelegramPostMetricSnapshot" snap
      WHERE snap."telegramPostId" = post.id AND snap."viewsCount" IS NOT NULL
        AND snap."collectedAt" BETWEEN post."postDate" + ((age.hours-age.tolerance)*INTERVAL '1 hour')
          AND LEAST(post."postDate" + ((age.hours+age.tolerance)*INTERVAL '1 hour'), ${now})
      ORDER BY ABS(EXTRACT(EPOCH FROM (snap."collectedAt" - post."postDate")) - age.hours*3600),
        snap."collectedAt", snap.id
      LIMIT 1
    ) sample ON TRUE
    WHERE post."workspaceId" = ${workspaceId} AND post."telegramChannelId" IN (${Prisma.join(channelIds)})
      AND post."postDate" BETWEEN ${range.from} AND ${range.to}
      AND post."postDate" + age.hours*INTERVAL '1 hour' <= ${now}
      AND NOT post."excludeFromAnalytics"
    GROUP BY post."telegramChannelId", age.hours
  `);
}
