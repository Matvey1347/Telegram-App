import { Prisma } from '@prisma/client';
import type {
  TelegramChannelAdTop,
  TelegramPostUnderTop,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { organicManagedPostWhere } from './telegram-managed-draft-editorial';
import { publicationSlotHolderWhere } from './telegram-managed-post-publication-slot';

/**
 * Sold ads (`p`) with the instant they go out (`s.at`). The real start may be
 * recorded only on the linked post. The time on top comes from the placement
 * snapshot: formats change later, a promise already sold does not.
 */
export const soldAdTops = Prisma.sql`
    FROM "TelegramAdSalePlacement" p
    LEFT JOIN "TelegramManagedPost" m ON m.id = p."managedPostId" AND m."workspaceId" = p."workspaceId" AND m."telegramChannelId" = p."telegramChannelId"
    LEFT JOIN "TelegramPost" t ON t.id = p."telegramPostId" AND t."workspaceId" = p."workspaceId" AND t."telegramChannelId" = p."telegramChannelId"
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

/**
 * For each ad being sold, a post of any kind at its exact time, else the first
 * ordinary post inside its hours on top: that one would push the ad down. One
 * request for the whole sale; selling stays allowed. A reader who may not see
 * every sale and promotion learns only that such a post takes the time.
 */
export async function readPostsUnderTops(
  db: PrismaService,
  workspaceId: string,
  ads: { channelId: string; at: string; minutes: number }[],
  seesAll = false,
): Promise<TelegramPostUnderTop[]> {
  if (!ads.length) return [];
  const windows = ads.map((ad) => {
    const from = +new Date(ad.at);
    return { ...ad, from, until: from + ad.minutes * 60_000 };
  });
  const range = {
    gte: new Date(windows.reduce((a, b) => Math.min(a, b.from), Infinity)),
    lt: new Date(windows.reduce((a, b) => Math.max(a, b.until), 0)),
  };
  const channels = { in: [...new Set(ads.map((ad) => ad.channelId))] };
  const exact = { in: [...new Set(windows.map((ad) => ad.from))].map((at) => new Date(at)) };
  const select = {
    id: true,
    title: true,
    telegramChannelId: true,
    scheduledAt: true,
    publishedAt: true,
    scheduleTargetAt: true,
  };
  const [posts, holders] = await Promise.all([
    db.telegramManagedPost.findMany({
      where: {
        ...organicManagedPostWhere({ workspaceId, telegramChannelId: '' }),
        // One post sent to several channels pushes an ad down like any other.
        postBatchDelivery: undefined,
        telegramChannelId: channels,
        AND: [
          publicationSlotHolderWhere,
          {
            OR: [
              { scheduledAt: range },
              { publishedAt: range },
              { scheduleTargetAt: range },
            ],
          },
        ],
      },
      select,
    }),
    db.telegramManagedPost.findMany({
      where: {
        workspaceId,
        telegramChannelId: channels,
        AND: [
          publicationSlotHolderWhere,
          { OR: [{ scheduledAt: exact }, { scheduleTargetAt: exact }] },
        ],
      },
      select,
    }),
  ]);
  const ordinary = new Set(posts.map((post) => post.id));
  // A native move in progress already counts at its new time.
  const timeOf = (post: (typeof posts)[number]) =>
    +(post.publishedAt ?? post.scheduleTargetAt ?? post.scheduledAt)!;
  return windows.flatMap(({ channelId, at, from, until }) => {
    const here = (post: (typeof posts)[number]) =>
      post.telegramChannelId === channelId;
    const first =
      holders.find((post) => here(post) && timeOf(post) === from) ??
      posts
        .filter(
          (post) => here(post) && timeOf(post) >= from && timeOf(post) < until,
        )
        .sort((a, b) => timeOf(a) - timeOf(b))[0];
    if (!first) return [];
    // A post that is out may be sold through its Telegram message alone.
    const open = seesAll || (ordinary.has(first.id) && !first.publishedAt);
    const postTitle = open ? first.title : null;
    const postAt = new Date(timeOf(first)).toISOString();
    return [{ channelId, at, postAt, postTitle }];
  });
}
