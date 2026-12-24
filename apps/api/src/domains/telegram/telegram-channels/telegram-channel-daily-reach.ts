import type { PrismaService } from '../../../prisma/prisma.service';
import {
  selectMetricSnapshotAtWindow,
  TELEGRAM_POST_PERFORMANCE_TARGETS,
  type PerformanceSnapshot,
} from './telegram-post-performance-math';

const DAY_MS = 24 * 3_600_000;
/** Posts older than 72h + tolerance are final; recompute only the recent tail. */
const RECALC_LOOKBACK_DAYS = 6;
const AGES = [24, 48, 72] as const;

export type ReachPost = {
  postDate: Date;
  metricSnapshots: Pick<PerformanceSnapshot, 'collectedAt' | 'viewsCount'>[];
};

export type DailyReachRow = {
  date: Date;
  postsCount: number;
  posts24h: number;
  views24h: number;
  posts48h: number;
  views48h: number;
  posts72h: number;
  views72h: number;
};

export function computeChannelDailyReach(
  posts: ReachPost[],
  now: Date,
): DailyReachRow[] {
  const byDay = new Map<number, DailyReachRow>();
  for (const post of posts) {
    const day = Math.floor(post.postDate.getTime() / DAY_MS) * DAY_MS;
    let row = byDay.get(day);
    if (!row) {
      row = {
        date: new Date(day),
        postsCount: 0,
        posts24h: 0,
        views24h: 0,
        posts48h: 0,
        views48h: 0,
        posts72h: 0,
        views72h: 0,
      };
      byDay.set(day, row);
    }
    row.postsCount += 1;
    const snapshots = post.metricSnapshots
      .filter((item) => item.viewsCount != null)
      .map((item) => ({
        ...item,
        reactionsCount: null,
        forwardsCount: null,
        commentsCount: null,
      }));
    for (const hours of AGES) {
      const target = TELEGRAM_POST_PERFORMANCE_TARGETS.find(
        (item) => item.hours === hours,
      )!;
      const found = selectMetricSnapshotAtWindow(
        post.postDate,
        snapshots,
        hours,
        target.toleranceHours,
        now,
      );
      if (!found) continue;
      row[`posts${hours}h`] += 1;
      row[`views${hours}h`] += found.viewsCount ?? 0;
    }
  }
  return [...byDay.values()].sort(
    (left, right) => left.date.getTime() - right.date.getTime(),
  );
}

/** Average views per post for any period: sum of daily sums / sum of counted posts. */
export function averageDailyReach(
  rows: Omit<DailyReachRow, 'date'>[],
) {
  const avg = (hours: (typeof AGES)[number]) => {
    const posts = rows.reduce((sum, row) => sum + row[`posts${hours}h`], 0);
    const views = rows.reduce((sum, row) => sum + row[`views${hours}h`], 0);
    return posts ? views / posts : null;
  };
  return { avg24h: avg(24), avg48h: avg(48), avg72h: avg(72) };
}

export async function recalculateChannelDailyReach(
  prisma: PrismaService,
  channelId: string,
  now = new Date(),
) {
  const from = new Date(
    Math.floor((now.getTime() - RECALC_LOOKBACK_DAYS * DAY_MS) / DAY_MS) *
      DAY_MS,
  );
  const posts = await prisma.telegramPost.findMany({
    where: {
      telegramChannelId: channelId,
      excludeFromAnalytics: false,
      postDate: { gte: from, lte: now },
    },
    select: {
      postDate: true,
      metricSnapshots: {
        where: { viewsCount: { not: null } },
        select: { collectedAt: true, viewsCount: true },
      },
    },
  });
  const rows = computeChannelDailyReach(posts, now);
  if (!rows.length) return 0;
  await prisma.$transaction(
    rows.map(({ date, ...values }) =>
      prisma.telegramChannelDailyReach.upsert({
        where: { telegramChannelId_date: { telegramChannelId: channelId, date } },
        create: { telegramChannelId: channelId, date, ...values },
        update: values,
        select: { id: true },
      }),
    ),
  );
  return rows.length;
}
