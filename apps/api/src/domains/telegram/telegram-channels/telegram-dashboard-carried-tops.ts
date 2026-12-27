import { Prisma } from '@prisma/client';
import type { TelegramDashboardCalendar } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { adTopUntil, soldAdTops } from './telegram-ad-tops';

/**
 * Time on top promised by ads that started before `from` and still lasts after
 * it: one row per deal in a channel, so that a deal can look past its own ad. The start and the end are checked in the database,
 * because the real start may be recorded only on the linked post and a promise
 * has no upper limit, so no age cut-off is safe.
 */
export async function readCarriedTops(
  db: PrismaService,
  workspaceId: string,
  channelIds: string[],
  from: Date,
): Promise<TelegramDashboardCalendar['carriedTops']> {
  if (!channelIds.length) return [];
  const rows = await db.$queryRaw<
    { channelId: string; adSaleId: string; until: Date }[]
  >`
    SELECT p."telegramChannelId" AS "channelId", p."telegramAdSaleId" AS "adSaleId", max(${adTopUntil}) AS until ${soldAdTops}
      AND p."workspaceId" = ${workspaceId} AND p."telegramChannelId" IN (${Prisma.join(channelIds)})
      -- An overdue ad that never went out promises nothing on the calendar.
      AND (COALESCE(p."publishedAt", m."publishedAt", t."postDate") IS NOT NULL
        OR p."scheduledAt" > ${new Date()})
      AND p."scheduledAt" < ${from} AND s.at < ${from}
    GROUP BY p."telegramChannelId", p."telegramAdSaleId"
    HAVING max(${adTopUntil}) > ${from}`;
  return rows.map((row) => ({
    channelId: row.channelId,
    adSaleId: row.adSaleId,
    until: row.until.toISOString(),
  }));
}
