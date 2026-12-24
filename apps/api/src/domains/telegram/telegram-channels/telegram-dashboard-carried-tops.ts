import { Prisma } from '@prisma/client';
import type { TelegramDashboardCalendar } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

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
    SELECT p."telegramChannelId" AS "channelId", p."telegramAdSaleId" AS "adSaleId",
      max(LEAST(s.at + p."topDurationMinutesSnapshot" * interval '1 minute', p."deletedAt")) AS until
    FROM "TelegramAdSalePlacement" p
    LEFT JOIN "TelegramManagedPost" m ON m.id = p."managedPostId"
    LEFT JOIN "TelegramPost" t ON t.id = p."telegramPostId"
    CROSS JOIN LATERAL (SELECT COALESCE(p."publishedAt", m."publishedAt", t."postDate", p."scheduledAt") AS at) s
    WHERE p."workspaceId" = ${workspaceId} AND p."telegramChannelId" IN (${Prisma.join(channelIds)})
      AND p.status NOT IN ('CANCELLED', 'DRAFT', 'MISSED')
      AND p."topDurationMinutesSnapshot" IS NOT NULL
      AND p."scheduledAt" < ${from} AND s.at < ${from}
    GROUP BY p."telegramChannelId", p."telegramAdSaleId"
    HAVING max(LEAST(s.at + p."topDurationMinutesSnapshot" * interval '1 minute', p."deletedAt")) > ${from}`;
  return rows.map((row) => ({
    channelId: row.channelId,
    adSaleId: row.adSaleId,
    until: row.until.toISOString(),
  }));
}
