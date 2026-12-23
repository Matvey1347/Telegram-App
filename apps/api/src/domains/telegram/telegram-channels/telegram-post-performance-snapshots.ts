import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  TELEGRAM_POST_PERFORMANCE_TARGETS,
  type PerformanceSnapshot,
} from './telegram-post-performance-math';

const POSTS_PER_QUERY = 100;
const LAST_TARGET = TELEGRAM_POST_PERFORMANCE_TARGETS.at(-1)!;

const hoursAfterPost = (hours: number) =>
  Prisma.sql`p."postDate" + make_interval(hours => ${hours}::int)`;

/**
 * Loads only the snapshots a score can use: those near an age target, plus the
 * latest one after the last target (final views). A post keeps hundreds of
 * snapshots, and loading them all for a channel blocked the API for 20 seconds.
 */
export async function loadPerformanceSnapshots(
  prisma: PrismaService,
  postIds: string[],
  now: Date,
) {
  const byPost = new Map<string, PerformanceSnapshot[]>();
  const nearTarget = Prisma.join(
    TELEGRAM_POST_PERFORMANCE_TARGETS.map(
      ({ hours, toleranceHours }) =>
        Prisma.sql`s."collectedAt" BETWEEN ${hoursAfterPost(hours - toleranceHours)} AND ${hoursAfterPost(hours + toleranceHours)}`,
    ),
    ' OR ',
  );
  const columns = Prisma.sql`s."collectedAt", s."viewsCount", s."reactionsCount", s."forwardsCount", s."commentsCount"`;
  for (let offset = 0; offset < postIds.length; offset += POSTS_PER_QUERY) {
    const ids = postIds.slice(offset, offset + POSTS_PER_QUERY);
    const rows = await prisma.$queryRaw<
      Array<PerformanceSnapshot & { telegramPostId: string }>
    >(Prisma.sql`
      SELECT p.id AS "telegramPostId", snapshot.*
      FROM "TelegramPost" p
      CROSS JOIN LATERAL (
        SELECT ${columns}
        FROM "TelegramPostMetricSnapshot" s
        WHERE s."telegramPostId" = p.id
          AND s."collectedAt" <= ${now}::timestamp
          AND (${nearTarget})
        UNION ALL
        (SELECT ${columns}
        FROM "TelegramPostMetricSnapshot" s
        WHERE s."telegramPostId" = p.id
          AND s."collectedAt" <= ${now}::timestamp
          AND s."collectedAt" > ${hoursAfterPost(LAST_TARGET.hours + LAST_TARGET.toleranceHours)}
        ORDER BY s."collectedAt" DESC
        LIMIT 1)
      ) snapshot
      WHERE p.id IN (${Prisma.join(ids)})
      ORDER BY snapshot."collectedAt"
    `);
    for (const { telegramPostId, ...snapshot } of rows) {
      const list = byPost.get(telegramPostId);
      if (list) list.push(snapshot);
      else byPost.set(telegramPostId, [snapshot]);
    }
  }
  return byPost;
}
