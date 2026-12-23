import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { flagCrossPromotionPosts } from './telegram-post-performance-cross-promotion';
import {
  comparablePostViews,
  scoreTelegramPostPerformance,
  TELEGRAM_POST_PERFORMANCE_LOOKBACK_DAYS,
  TELEGRAM_POST_PERFORMANCE_METHOD_VERSION,
} from './telegram-post-performance-math';
import { loadPerformanceSnapshots } from './telegram-post-performance-snapshots';

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 500;
/** Prisma closes a transaction after 5 s; a full batch of remote upserts takes longer and used to roll back every score. */
const WRITE_CHUNK_SIZE = 25;
const RECALC_AFTER_MS = 20 * 60 * 60 * 1000;

const performancePostSelect = {
  id: true,
  telegramChannelId: true,
  telegramMessageId: true,
  text: true,
  formattedText: true,
  postDate: true,
  viewsCount: true,
  reactionsCount: true,
  forwardsCount: true,
  commentsCount: true,
  hasMedia: true,
  mediaKind: true,
  imageUrls: true,
  excludeFromAnalytics: true,
  performance: { select: { manualClassification: true } },
  adSalePlacements: { select: { id: true } },
  managedPosts: {
    select: {
      id: true,
      aiPostingGeneration: { select: { id: true } },
      adSalePlacements: { select: { id: true } },
      mutualPromotionDelivery: { select: { id: true } },
    },
  },
} as const;

export type PerformanceChannelSetting = {
  telegramChannelId: string;
  workspaceId: string;
  timezone: string;
};

export async function recomputeTelegramPostPerformanceBatch(
  prisma: PrismaService,
  settings: PerformanceChannelSetting[],
  priorityIds: string[],
  now = new Date(),
  batchLimit = BATCH_SIZE,
) {
  if (!settings.length) return 0;
  priorityIds = [...new Set(priorityIds)].slice(0, batchLimit);
  const channelIds = settings.map((item) => item.telegramChannelId);
  const staleBefore = new Date(now.getTime() - RECALC_AFTER_MS);
  const priorityRows = priorityIds.length
    ? await prisma.telegramPost.findMany({
        where: { id: { in: priorityIds } },
        select: performancePostSelect,
      })
    : [];
  const backfillRows = await prisma.telegramPost.findMany({
    where: {
      telegramChannelId: { in: channelIds },
      OR: [
        { performance: null },
        {
          performance: {
            is: {
              methodVersion: { not: TELEGRAM_POST_PERFORMANCE_METHOD_VERSION },
            },
          },
        },
        {
          postDate: { gte: new Date(now.getTime() - 8 * DAY_MS) },
          performance: { is: { computedAt: { lt: staleBefore } } },
        },
      ],
      ...(priorityIds.length ? { id: { notIn: priorityIds } } : {}),
    },
    // Newest first: the learning block and the agents read the last 60 days, old history can wait.
    orderBy: { postDate: 'desc' },
    take: Math.max(0, batchLimit - priorityRows.length),
    select: performancePostSelect,
  });
  const rows = [...priorityRows, ...backfillRows];
  if (!rows.length) return 0;
  const settingsByChannel = new Map(
    settings.map((item) => [item.telegramChannelId, item]),
  );
  const operations: Prisma.PrismaPromise<unknown>[] = [];
  for (const channelId of [
    ...new Set(rows.map((row) => row.telegramChannelId)),
  ]) {
    const channelRows = rows.filter(
      (row) => row.telegramChannelId === channelId,
    );
    const firstDate = Math.min(
      ...channelRows.map((row) => row.postDate.getTime()),
    );
    const lastDate = Math.max(
      ...channelRows.map((row) => row.postDate.getTime()),
    );
    const comparableRows = await prisma.telegramPost.findMany({
      where: {
        telegramChannelId: channelId,
        postDate: {
          gte: new Date(
            firstDate - TELEGRAM_POST_PERFORMANCE_LOOKBACK_DAYS * DAY_MS,
          ),
          lte: new Date(lastDate),
        },
      },
      select: performancePostSelect,
    });
    const allRows = new Map(
      [...comparableRows, ...channelRows].map((row) => [row.id, row]),
    );
    const snapshots = await loadPerformanceSnapshots(
      prisma,
      [...allRows.keys()],
      now,
    );
    const mapped = await flagCrossPromotionPosts(
      prisma,
      channelId,
      [...allRows.values()].map((row) => ({
        ...row,
        metricSnapshots: snapshots.get(row.id) ?? [],
      })),
    );
    const mappedById = new Map(mapped.map((row) => [row.id, row]));
    const comparable = mapped.flatMap(
      (row) => comparablePostViews(row, now) ?? [],
    );
    const timezone = settingsByChannel.get(channelId)?.timezone || 'UTC';
    for (const row of channelRows) {
      const input = mappedById.get(row.id);
      if (!input) continue;
      const result = scoreTelegramPostPerformance(
        input,
        comparable,
        timezone,
        now,
      );
      operations.push(
        prisma.telegramPostPerformance.upsert({
          where: { telegramPostId: row.id },
          create: result,
          update: result,
          select: { telegramPostId: true },
        }),
      );
    }
  }
  // Each row is an independent idempotent upsert, so a failed chunk only delays its own rows.
  for (let offset = 0; offset < operations.length; offset += WRITE_CHUNK_SIZE)
    await prisma.$transaction(
      operations.slice(offset, offset + WRITE_CHUNK_SIZE),
    );
  return operations.length;
}

export async function recomputeTelegramPostPerformanceForChannel(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
  postIds: string[],
  now = new Date(),
) {
  const setting = await prisma.telegramAiPostingSettings.findFirst({
    where: { workspaceId, telegramChannelId: channelId },
    select: {
      workspaceId: true,
      telegramChannelId: true,
      telegramChannel: {
        select: { workspace: { select: { timezone: true } } },
      },
    },
  });
  if (!setting) return 0;
  return recomputeTelegramPostPerformanceBatch(
    prisma,
    [
      {
        workspaceId: setting.workspaceId,
        telegramChannelId: setting.telegramChannelId,
        timezone: setting.telegramChannel.workspace?.timezone || 'UTC',
      },
    ],
    postIds,
    now,
  );
}
