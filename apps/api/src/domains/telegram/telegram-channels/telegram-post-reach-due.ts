import type { PrismaService } from '../../../prisma/prisma.service';
import {
  collectibleAgeTargets,
  selectMetricSnapshotAtWindow,
  TELEGRAM_POST_PERFORMANCE_TARGETS,
} from './telegram-post-performance-math';

const HOUR = 3_600_000;

/** Only fetch older known messages outside the ordinary recent history batch. */
export async function missingReachMessageIds(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
  returnedMessageIds: string[],
  now: Date,
) {
  const targets = TELEGRAM_POST_PERFORMANCE_TARGETS.filter(
    ({ hours }) => hours <= 72,
  );
  const rows = await prisma.telegramPost.findMany({
    where: {
      workspaceId,
      telegramChannelId: channelId,
      telegramMessageId: { notIn: returnedMessageIds },
      excludeFromAnalytics: false,
      OR: targets.map(({ hours, toleranceHours }) => ({
        postDate: {
          gte: new Date(now.getTime() - (hours + toleranceHours) * HOUR),
          lte: new Date(now.getTime() - hours * HOUR),
        },
      })),
    },
    select: {
      telegramMessageId: true,
      postDate: true,
      metricSnapshots: {
        where: { collectedAt: { gte: new Date(now.getTime() - 12 * HOUR) } },
        select: {
          collectedAt: true,
          viewsCount: true,
          reactionsCount: true,
          forwardsCount: true,
          commentsCount: true,
        },
      },
    },
    orderBy: { postDate: 'asc' },
    take: 1000,
  });
  return rows
    .filter((row) =>
      collectibleAgeTargets(row.postDate, now)
        .filter(({ hours }) => hours <= 72)
        .some(
          ({ hours, toleranceHours }) =>
            !selectMetricSnapshotAtWindow(
              row.postDate,
              row.metricSnapshots.filter(
                ({ viewsCount }) => viewsCount != null,
              ),
              hours,
              toleranceHours,
              now,
            ),
        ),
    )
    .map(({ telegramMessageId }) => telegramMessageId);
}
