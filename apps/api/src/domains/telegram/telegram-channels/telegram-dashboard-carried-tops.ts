import { BadRequestException } from '@nestjs/common';
import type { TelegramDashboardCalendar } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

const LOOKBACK_MINUTES = 2 * 24 * 60;

/** Time on top promised by ads placed before `from` that still lasts inside the range. */
export async function readCarriedTops(
  db: PrismaService,
  scope: { workspaceId: string; telegramChannelId: { in: string[] } },
  from: Date,
  limit: number,
): Promise<TelegramDashboardCalendar['carriedTops']> {
  const recent = { gte: new Date(+from - LOOKBACK_MINUTES * 60000) };
  const ads = await db.telegramAdSalePlacement.findMany({
    where: {
      ...scope,
      status: { notIn: ['CANCELLED', 'DRAFT', 'MISSED'] },
      scheduledAt: { lt: from },
      topDurationMinutesSnapshot: { not: null },
      // The promise has no upper limit, so a longer one is looked up however old it is.
      OR: [
        { scheduledAt: recent },
        { publishedAt: recent },
        { topDurationMinutesSnapshot: { gt: LOOKBACK_MINUTES } },
      ],
    },
    take: limit + 1,
    select: {
      telegramChannelId: true,
      scheduledAt: true,
      publishedAt: true,
      deletedAt: true,
      topDurationMinutesSnapshot: true,
      managedPost: { select: { publishedAt: true } },
      telegramPost: { select: { postDate: true } },
    },
  });
  if (ads.length > limit)
    throw new BadRequestException(
      'Select fewer channels or a shorter calendar range',
    );
  return ads.flatMap((ad) => {
    const at =
      ad.publishedAt ??
      ad.managedPost?.publishedAt ??
      ad.telegramPost?.postDate ??
      ad.scheduledAt;
    const until = Math.min(
      +at + (ad.topDurationMinutesSnapshot ?? 0) * 60000,
      ad.deletedAt?.getTime() ?? Infinity,
    );
    // An ad published inside the range is one of its own placements.
    return at < from && until > +from
      ? [
          {
            channelId: ad.telegramChannelId,
            until: new Date(until).toISOString(),
          },
        ]
      : [];
  });
}
