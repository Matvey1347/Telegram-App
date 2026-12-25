import { Prisma } from '@prisma/client';
import type { TelegramChannelAdTop } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * Sold ads (`p`) with the instant they go out (`s.at`). The real start may be
 * recorded only on the linked post. The time on top comes from the placement
 * snapshot: formats change later, a promise already sold does not.
 */
export const soldAdTops = Prisma.sql`
    FROM "TelegramAdSalePlacement" p
    LEFT JOIN "TelegramManagedPost" m ON m.id = p."managedPostId"
    LEFT JOIN "TelegramPost" t ON t.id = p."telegramPostId"
    CROSS JOIN LATERAL (SELECT COALESCE(p."publishedAt", m."publishedAt", t."postDate", p."scheduledAt") AS at) s
    WHERE p.status NOT IN ('CANCELLED', 'DRAFT', 'MISSED')
      AND p."topDurationMinutesSnapshot" IS NOT NULL`;
export const adTopUntil = Prisma.sql`LEAST(s.at + p."topDurationMinutesSnapshot" * interval '1 minute', p."deletedAt")`;

/**
 * Slots an automatic choice may give to an ordinary post: a post inside
 * [ad, ad + time on top) of the same channel would push the ad down. A person
 * may still take such a slot, so nothing here refuses a schedule request.
 */
export async function slotsOutsideAdTops<
  Slot extends { scheduledAt: Date | string },
>(
  db: PrismaService,
  scope: { workspaceId: string; telegramChannelId: string },
  slots: Slot[],
): Promise<Slot[]> {
  if (!slots.length) return [];
  const times = slots.map((slot) => +new Date(slot.scheduledAt));
  const first = new Date(times.reduce((a, b) => Math.min(a, b)));
  const last = new Date(times.reduce((a, b) => Math.max(a, b)));
  const tops = await db.$queryRaw<{ at: Date; until: Date }[]>`
    SELECT s.at AS at, ${adTopUntil} AS until ${soldAdTops}
      AND p."workspaceId" = ${scope.workspaceId} AND p."telegramChannelId" = ${scope.telegramChannelId}
      AND s.at <= ${last} AND ${adTopUntil} > ${first}`;
  return slots.filter(
    (_, index) =>
      !tops.some((top) => times[index] >= +top.at && times[index] < +top.until),
  );
}

/**
 * The ad a post a person puts at `at` would push down. No age cut-off: a sold
 * promise may last longer than a day.
 */
export async function readAdTopAt(
  db: PrismaService,
  scope: { workspaceId: string; telegramChannelId: string },
  at: Date,
): Promise<TelegramChannelAdTop> {
  const [row] = await db.$queryRaw<{ at: Date | null }[]>`
    SELECT max(s.at) AS at ${soldAdTops}
      AND p."workspaceId" = ${scope.workspaceId} AND p."telegramChannelId" = ${scope.telegramChannelId}
      AND s.at < ${at} AND ${adTopUntil} > ${at}`;
  return { startedAt: row?.at?.toISOString() ?? null };
}
