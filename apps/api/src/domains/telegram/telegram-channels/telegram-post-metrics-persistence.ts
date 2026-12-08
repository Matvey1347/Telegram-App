import type { Prisma } from '@prisma/client';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import {
  isSnapshotAtPerformanceAgePoint,
  collectibleAgeTargets,
  selectMetricSnapshotAtWindow,
} from './telegram-post-performance-math';

export async function readMetricPosts(
  db: Prisma.TransactionClient,
  workspaceId: string,
  channelId: string,
  incomingMessageIds: string[],
  now = new Date(),
) {
  return incomingMessageIds.length
    ? await db.telegramPost.findMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          telegramMessageId: { in: incomingMessageIds },
        },
        select: {
          id: true,
          telegramMessageId: true,
          postDate: true,
          text: true,
          formattedText: true,
          hasMedia: true,
          mediaKind: true,
          imageUrls: true,
          viewsCount: true,
          forwardsCount: true,
          reactionsCount: true,
          commentsCount: true,
          reactions: true,
          rawMessage: true,
          metricSnapshots: {
            where: {
              collectedAt: {
                gte: new Date(+now - 8 * 24 * 60 * 60 * 1000),
              },
            },
            select: {
              collectedAt: true,
              viewsCount: true,
              reactionsCount: true,
              forwardsCount: true,
              commentsCount: true,
            },
          },
        },
      })
    : [];
}

export type MetricRow = Omit<
  Awaited<ReturnType<TelegramMtprotoClient['getChannelPostsMetrics']>>[number],
  'rawMessage'
> & { rawMessage: unknown };
type MetricRules = {
  hasPermanentImage(value: unknown): value is string[];
  postMetricsChanged(
    existing: Record<string, unknown>,
    incoming: Record<string, unknown>,
  ): boolean;
  metricValue(value: unknown): string;
};
export async function writeMetricRows(input: {
  db: Prisma.TransactionClient;
  workspaceId: string;
  channelId: string;
  rows: MetricRow[];
  currentRows: Awaited<ReturnType<typeof readMetricPosts>>;
  imageUrlsByMessageId: ReadonlyMap<string, string[]>;
  captureAgeSnapshots: boolean;
  observedAt?: Date;
  rules: MetricRules;
  onProgress?: (index: number) => Promise<void>;
}) {
  const {
    db,
    workspaceId,
    channelId,
    rows,
    currentRows,
    imageUrlsByMessageId,
    captureAgeSnapshots,
    observedAt,
    rules,
    onProgress,
  } = input;
  const currentByMessageId = new Map(
    currentRows.map((post) => [String(post.telegramMessageId), post]),
  );
  const batchAffectedDays = new Set<string>();
  const snapshotPostIds = new Set<string>();
  let changedPosts = 0;
  let imageUrlsUpdated = 0;
  let snapshotsCreated = 0;
  for (const [index, post] of rows.entries()) {
    if (index > 0 && index % 100 === 0) await onProgress?.(index);
    const existing = currentByMessageId.get(String(post.telegramMessageId));
    const imageUrls =
      (existing && rules.hasPermanentImage(existing.imageUrls)
        ? existing.imageUrls
        : imageUrlsByMessageId.get(String(post.telegramMessageId))) ?? [];
    const metricsChanged =
      !existing || rules.postMetricsChanged(existing, post);
    const imageChanged =
      Boolean(existing) &&
      rules.metricValue(existing?.imageUrls ?? []) !==
        rules.metricValue(imageUrls);
    const ageSnapshotNeeded =
      captureAgeSnapshots &&
      collectibleAgeTargets(post.postDate, observedAt ?? new Date()).some(
        (target) =>
          !selectMetricSnapshotAtWindow(
            post.postDate,
            (existing?.metricSnapshots ?? []).filter(
              (snapshot) => snapshot.viewsCount != null,
            ),
            target.hours,
            target.toleranceHours,
            observedAt ?? new Date(),
          ),
      );
    if (!metricsChanged && !imageChanged && !ageSnapshotNeeded) continue;
    if (existing && !metricsChanged && imageChanged) {
      await db.telegramPost.update({
        where: { id: existing.id },
        data: { imageUrls },
      });
      imageUrlsUpdated += 1;
      if (ageSnapshotNeeded) {
        await db.telegramPostMetricSnapshot.create({
          data: {
            telegramPostId: existing.id,
            ...(observedAt && { collectedAt: observedAt }),
            viewsCount: post.viewsCount,
            forwardsCount: post.forwardsCount,
            reactionsCount: post.reactionsCount,
            commentsCount: post.commentsCount,
            reactions: post.reactions,
          },
        });
        snapshotsCreated += 1;
        if (
          isSnapshotAtPerformanceAgePoint(
            post.postDate,
            observedAt ?? new Date(),
          )
        )
          snapshotPostIds.add(existing.id);
      }
      continue;
    }
    if (existing && !metricsChanged && ageSnapshotNeeded) {
      await db.telegramPostMetricSnapshot.create({
        data: {
          telegramPostId: existing.id,
          ...(observedAt && { collectedAt: observedAt }),
          viewsCount: post.viewsCount,
          forwardsCount: post.forwardsCount,
          reactionsCount: post.reactionsCount,
          commentsCount: post.commentsCount,
          reactions: post.reactions,
        },
      });
      snapshotsCreated += 1;
      if (
        isSnapshotAtPerformanceAgePoint(post.postDate, observedAt ?? new Date())
      )
        snapshotPostIds.add(existing.id);
      continue;
    }
    const data = {
      postDate: post.postDate,
      text: post.text,
      formattedText: post.formattedText,
      hasMedia: post.hasMedia,
      mediaKind: post.mediaKind,
      viewsCount: post.viewsCount,
      forwardsCount: post.forwardsCount,
      reactionsCount: post.reactionsCount,
      commentsCount: post.commentsCount,
      reactions: post.reactions,
      rawMessage: post.rawMessage as Prisma.InputJsonValue,
      imageUrls,
    };
    const upserted = existing
      ? await db.telegramPost.update({
          where: { id: existing.id },
          data,
        })
      : await db.telegramPost.create({
          data: {
            workspaceId,
            telegramChannelId: channelId,
            telegramMessageId: post.telegramMessageId,
            ...data,
          },
        });
    await db.telegramPostMetricSnapshot.create({
      data: {
        telegramPostId: upserted.id,
        ...(observedAt && { collectedAt: observedAt }),
        viewsCount: post.viewsCount,
        forwardsCount: post.forwardsCount,
        reactionsCount: post.reactionsCount,
        commentsCount: post.commentsCount,
        reactions: post.reactions,
      },
    });
    changedPosts += 1;
    snapshotsCreated += 1;
    if (
      isSnapshotAtPerformanceAgePoint(post.postDate, observedAt ?? new Date())
    )
      snapshotPostIds.add(upserted.id);
    if (existing)
      batchAffectedDays.add(existing.postDate.toISOString().slice(0, 10));
    batchAffectedDays.add(post.postDate.toISOString().slice(0, 10));
  }
  return {
    batchAffectedDays,
    snapshotPostIds,
    changedPosts,
    imageUrlsUpdated,
    snapshotsCreated,
  };
}
