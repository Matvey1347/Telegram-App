import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  TELEGRAM_POST_PERFORMANCE_TARGETS,
  type PerformanceSnapshot,
} from './telegram-post-performance-math';

const POSTS_PER_QUERY = 100;
const FINAL_HOURS = TELEGRAM_POST_PERFORMANCE_TARGETS.at(-1)!.hours;

const hoursAfterPost = (hours: number) =>
  Prisma.sql`(p."postDate" + make_interval(hours => ${hours}::int))`;

/**
 * Loads only the snapshots a score can use, at most nine per post: the nearest
 * one to each age target, the nearest with views, and the latest after the last
 * target (final views). A post keeps hundreds of snapshots, and loading them all
 * for a channel blocked the API for 20 seconds.
 *
 * Ties resolve as in a read of the history in ascending order: the earlier
 * snapshot wins, then the lower id.
 */
export async function loadPerformanceSnapshots(
  prisma: PrismaService,
  postIds: string[],
  now: Date,
) {
  const byPost = new Map<string, PerformanceSnapshot[]>();
  const pickOne = (condition: Prisma.Sql, order: Prisma.Sql) => Prisma.sql`
    (SELECT s.id, s."collectedAt", s."viewsCount", s."reactionsCount", s."forwardsCount", s."commentsCount"
    FROM "TelegramPostMetricSnapshot" s
    WHERE s."telegramPostId" = p.id
      AND s."collectedAt" <= ${now}::timestamp
      AND ${condition}
    ORDER BY ${order}, s.id
    LIMIT 1)`;
  const picks = TELEGRAM_POST_PERFORMANCE_TARGETS.flatMap(
    ({ hours, toleranceHours }) => {
      const near = Prisma.sql`s."collectedAt" BETWEEN ${hoursAfterPost(hours - toleranceHours)} AND ${hoursAfterPost(hours + toleranceHours)}`;
      const nearest = Prisma.sql`ABS(EXTRACT(EPOCH FROM s."collectedAt" - ${hoursAfterPost(hours)})), s."collectedAt"`;
      return [
        pickOne(near, nearest),
        pickOne(Prisma.sql`${near} AND s."viewsCount" IS NOT NULL`, nearest),
      ];
    },
  );
  picks.push(
    pickOne(
      Prisma.sql`s."collectedAt" >= ${hoursAfterPost(FINAL_HOURS)}`,
      Prisma.sql`s."collectedAt" DESC`,
    ),
  );
  for (let offset = 0; offset < postIds.length; offset += POSTS_PER_QUERY) {
    const ids = postIds.slice(offset, offset + POSTS_PER_QUERY);
    // UNION drops a snapshot picked for more than one reason.
    const rows = await prisma.$queryRaw<
      Array<PerformanceSnapshot & { telegramPostId: string }>
    >(Prisma.sql`
      SELECT p.id AS "telegramPostId", snapshot."collectedAt",
        snapshot."viewsCount", snapshot."reactionsCount",
        snapshot."forwardsCount", snapshot."commentsCount"
      FROM "TelegramPost" p
      CROSS JOIN LATERAL (${Prisma.join(picks, ' UNION ')}) snapshot
      WHERE p.id IN (${Prisma.join(ids)})
      ORDER BY snapshot."collectedAt", snapshot.id
    `);
    for (const { telegramPostId, ...snapshot } of rows) {
      const list = byPost.get(telegramPostId);
      if (list) list.push(snapshot);
      else byPost.set(telegramPostId, [snapshot]);
    }
  }
  return byPost;
}
