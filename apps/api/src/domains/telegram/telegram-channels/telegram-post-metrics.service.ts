import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { recalculateChannelDailyReach } from './telegram-channel-daily-reach';
import { recomputeTelegramPostPerformanceForChannel } from './telegram-post-performance-recompute';
import { missingReachMessageIds } from './telegram-post-reach-due';
import { isSnapshotAtPerformanceAgePoint } from './telegram-post-performance-math';
import {
  Prisma,
  TelegramChannelDataType,
  TelegramDataSourceStatus,
  TelegramSourceType,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  B2ObjectStorageService,
  isSupportedImmutableMediaMimeType,
} from '../../../common/object-storage/b2-object-storage.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { ApplicationLoggerService } from '../../operations/application-logs/application-logger.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  DEFAULT_TELEGRAM_CHANNEL_POST_SYNC_LIMIT,
  MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT,
} from './telegram-channel-sync-limits';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { trackChannelSource } from './channel-source-state';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { BulkProgressCallback } from './telegram-channels.internal';
import {
  collectibleAgeTargets,
  selectMetricSnapshotAtWindow,
} from './telegram-post-performance-math';

@Injectable()
export class TelegramPostMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly applicationLogger: ApplicationLoggerService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
    private readonly objectStorage: B2ObjectStorageService,
  ) {}
  private readonly logger = new Logger('TelegramChannelsService');

  private readonly defaultPostSyncLimit =
    DEFAULT_TELEGRAM_CHANNEL_POST_SYNC_LIMIT;

  async syncPostsMetrics(
    userId: string,
    channelId: string,
    dto: {
      telegramUserAccountId?: string;
      postLimit?: number;
      messageIds?: string[];
      captureAgeSnapshots?: boolean;
    },
    onProgress?: BulkProgressCallback,
    progressStep = { current: 3, total: 8 },
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const result = await this.syncPostsMetricsForWorkspace(
      workspaceId,
      channelId,
      dto,
      onProgress,
      progressStep,
    );
    this.telegramChannelsSupportService.invalidateTelegramChannelReadCache(
      userId,
      workspaceId,
    );
    return result;
  }

  async syncPostsMetricsForWorkspace(
    workspaceId: string,
    channelId: string,
    dto: {
      telegramUserAccountId?: string;
      postLimit?: number;
      messageIds?: string[];
      captureAgeSnapshots?: boolean;
    },
    onProgress?: BulkProgressCallback,
    progressStep = { current: 3, total: 8 },
  ) {
    const collect = () =>
      this.collectPostsMetricsForWorkspace(
        workspaceId,
        channelId,
        dto,
        onProgress,
        progressStep,
      );
    return dto.messageIds?.length
      ? collect()
      : trackChannelSource(
          this.prisma,
          workspaceId,
          channelId,
          'syncIncludePostMetrics',
          'POST_METRICS',
          collect,
        );
  }

  private async collectPostsMetricsForWorkspace(
    workspaceId: string,
    channelId: string,
    dto: {
      telegramUserAccountId?: string;
      postLimit?: number;
      messageIds?: string[];
      captureAgeSnapshots?: boolean;
    },
    onProgress?: BulkProgressCallback,
    progressStep = { current: 3, total: 8 },
  ) {
    const startedAt = Date.now();
    const channel = (await (this.prisma.telegramChannel as any).findFirst({
      where: { id: channelId, workspaceId, isActive: true },
    })) as {
      id: string;
      username: string | null;
      telegramChatId: string | null;
    } | null;
    if (!channel) throw new NotFoundException('Telegram channel not found');
    const importPolicy =
      await this.telegramChannelCatalogService.getChannelSyncCutoffs(
        workspaceId,
        channelId,
      );
    const account = await this.telegramChannelAccessService.connectedAccount(
      workspaceId,
      channelId,
      dto.telegramUserAccountId,
    );
    const channelReference =
      this.telegramChannelAccessService.mtprotoChannelReference(channel);
    if (!channelReference.telegramChatId && !channelReference.username)
      throw new BadRequestException('Channel must have username or chatId');
    try {
      const metrics = await this.mtprotoClient.getChannelPostsMetrics({
        ...this.telegramChannelAccessService.accountCredentials(account),
        channel: channelReference,
        messageIds: dto.messageIds,
        postLimit: Math.min(
          MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT,
          Math.max(1, dto.postLimit || this.defaultPostSyncLimit),
        ),
      });
      if (dto.captureAgeSnapshots && !dto.messageIds?.length) {
        const dueIds = await missingReachMessageIds(this.prisma, workspaceId, channelId, metrics.map((post) => String(post.telegramMessageId)), new Date());
        for (let offset = 0; offset < dueIds.length; offset += 100) {
          try {
            metrics.push(...await this.mtprotoClient.getChannelPostsMetrics({
              ...this.telegramChannelAccessService.accountCredentials(account),
              channel: channelReference,
              messageIds: dueIds.slice(offset, offset + 100),
            }));
          } catch {
            this.logger.warn(`Reach age-point lookup failed for channel=${channelId}; ordinary metrics will still be saved`);
          }
        }
      }
      await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
        onProgress,
        progressStep.current,
        progressStep.total,
        `Downloaded ${metrics.length} posts, saving metrics to the database`,
      );
      const snapshotPostIds: string[] = [];
      const persistence = await this.persistPostMetrics(
        workspaceId,
        channel.id,
        metrics,
        onProgress,
        progressStep,
        {
          credentials:
            this.telegramChannelAccessService.accountCredentials(account),
          channel: channelReference,
        },
        dto.captureAgeSnapshots === true,
        (postIds) => snapshotPostIds.push(...postIds),
      );
      await this.recomputeAiPostingPerformance(
        workspaceId,
        channel.id,
        snapshotPostIds,
      );
      const changed =
        persistence.changedPosts > 0 || persistence.snapshotsCreated > 0;
      if (changed) {
        for (const dataType of [
          TelegramChannelDataType.POSTS,
          TelegramChannelDataType.VIEWS,
          TelegramChannelDataType.REACTIONS,
        ]) {
          await this.sourceAccessService.recordDataSource({
            workspaceId,
            channelId,
            sourceId: account.id,
            sourceType: TelegramSourceType.MTPROTO,
            dataType,
            status: TelegramDataSourceStatus.SUCCESS,
            sourceDisplayName:
              this.telegramChannelAccessService.sourceDisplayName(account),
            metadata: { syncedPosts: metrics.length },
          });
        }
      }
      const audienceSnapshot = changed
        ? await this.telegramChannelsSupportService.createAudienceSnapshotSafely(
            channelId,
            'sync',
          )
        : null;
      const result = {
        source: 'mtproto',
        ...this.telegramChannelCatalogService.syncCutoffMetadata(importPolicy),
        syncedPosts: metrics.length,
        ...persistence,
        audienceSnapshot,
      };
      return result;
    } catch (error) {
      this.logger.error(
        `MTProto post metrics sync failed for channel=${channelId}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      this.applicationLogger.writeStructured({
        level: 'error',
        kind: 'integration',
        source: 'TelegramChannelsService',
        event: 'telegram.post_metrics_sync.failed',
        message:
          error instanceof Error
            ? error.message
            : 'Failed to sync channel post metrics',
        workspaceId,
        durationMs: Date.now() - startedAt,
        errorName: error instanceof Error ? error.name : 'Error',
        stack: error instanceof Error ? error.stack || null : null,
        metadata: { channelId, sourceAccountId: account.id },
      });
      throw new InternalServerErrorException(
        'Failed to sync channel post metrics',
      );
    }
  }

  public async persistPostMetrics(
    workspaceId: string,
    channelId: string,
    metrics: any[],
    onProgress?: BulkProgressCallback,
    progressStep = { current: 3, total: 8 },
    mediaContext?: {
      credentials: { apiId: string; apiHash: string; session: string };
      channel: Parameters<
        TelegramMtprotoClient['downloadChannelMessagesMedia']
      >[0]['channel'];
    },
    captureAgeSnapshots = false,
    onSnapshotsCreated?: (postIds: string[]) => void,
  ) {
    const affectedDays = new Set<string>();
    const incomingMessageIds = metrics.map((post) =>
      String(post.telegramMessageId),
    );
    // Fetch only the window returned by Telegram. A missing item from this
    // window is not a deleted historical post, so it must not cause every old
    // day in a channel to be recalculated on each sync.
    const persisted = incomingMessageIds.length
      ? await this.prisma.telegramPost.findMany({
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
                  gte: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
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
    const existingByMessageId = new Map(
      persisted.map((post) => [String(post.telegramMessageId), post]),
    );
    const imageUrlsByMessageId = new Map<string, string[]>();
    const mediaCandidates = mediaContext
      ? metrics.filter((post) => {
          const existing = existingByMessageId.get(
            String(post.telegramMessageId),
          );
          return post.hasMedia && !this.hasPermanentImage(existing?.imageUrls);
        })
      : [];
    let imageUrlsFailed = 0;
    if (mediaContext && mediaCandidates.length) {
      for (let offset = 0; offset < mediaCandidates.length; offset += 50) {
        const batch = mediaCandidates.slice(offset, offset + 50);
        try {
          const downloaded =
            await this.mtprotoClient.downloadChannelMessagesMedia({
              ...mediaContext.credentials,
              channel: mediaContext.channel,
              allowPartial: true,
              messageIds: batch.map((post) => String(post.telegramMessageId)),
            });
          const supportedMedia = downloaded.filter((item) =>
            isSupportedImmutableMediaMimeType(item.mimeType),
          );
          let persisted = 0;
          const storageController = new AbortController();
          const storageSignal = storageController.signal;
          const storageTimer = setTimeout(
            () => storageController.abort(),
            30_000,
          );
          storageTimer.unref?.();
          try {
            const stored = await this.objectStorage.persistImmutableMedia(
              supportedMedia.map((item) => ({
                bytes: item.buffer,
                mimeType: item.mimeType,
              })),
              storageSignal,
            );
            supportedMedia.forEach((item, index) => {
              imageUrlsByMessageId.set(item.messageId, [stored.urls[index]]);
              persisted += 1;
            });
          } catch {
            this.logger.warn(
              `Telegram post media batch persistence failed for channel=${channelId}${storageSignal.aborted ? ' (deadline reached)' : '; retrying individually'}`,
            );
            for (const item of supportedMedia) {
              if (storageSignal.aborted) break;
              try {
                const stored = await this.objectStorage.persistImmutableMedia(
                  [{ bytes: item.buffer, mimeType: item.mimeType }],
                  storageSignal,
                );
                if (stored.urls[0]) {
                  imageUrlsByMessageId.set(item.messageId, [stored.urls[0]]);
                  persisted += 1;
                }
              } catch {
                this.logger.warn(
                  `Telegram post media persistence failed for channel=${channelId} message=${item.messageId}`,
                );
              }
            }
          } finally {
            clearTimeout(storageTimer);
          }
          imageUrlsFailed += batch.length - persisted;
        } catch {
          imageUrlsFailed += batch.length;
          this.logger.warn(
            `Telegram post media persistence failed for channel=${channelId}`,
          );
        }
      }
    }
    let changedPosts = 0;
    let imageUrlsUpdated = 0;
    let snapshotsCreated = 0;
    const snapshotPostIds = new Set<string>();
    for (const [index, post] of metrics.entries()) {
      if (index > 0 && index % 100 === 0) {
        await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
          onProgress,
          progressStep.current,
          progressStep.total,
          `Saved ${index}/${metrics.length} post metrics`,
        );
      }
      const existing = existingByMessageId.get(String(post.telegramMessageId));
      const imageUrls =
        (existing && this.hasPermanentImage(existing.imageUrls)
          ? existing.imageUrls
          : imageUrlsByMessageId.get(String(post.telegramMessageId))) ?? [];
      const metricsChanged =
        !existing || this.postMetricsChanged(existing, post);
      const imageChanged =
        Boolean(existing) &&
        this.metricValue(existing?.imageUrls ?? []) !==
          this.metricValue(imageUrls);
      const ageSnapshotNeeded =
        captureAgeSnapshots &&
        collectibleAgeTargets(post.postDate, new Date()).some(
          (target) =>
            !selectMetricSnapshotAtWindow(
              post.postDate,
              (existing?.metricSnapshots ?? []).filter((snapshot) => snapshot.viewsCount != null),
              target.hours,
              target.toleranceHours,
              new Date(),
            ),
        );
      if (!metricsChanged && !imageChanged && !ageSnapshotNeeded) continue;
      if (existing && !metricsChanged && imageChanged) {
        await this.prisma.telegramPost.update({
          where: { id: existing.id },
          data: { imageUrls },
        });
        imageUrlsUpdated += 1;
        if (ageSnapshotNeeded) {
          await this.prisma.telegramPostMetricSnapshot.create({
            data: {
              telegramPostId: existing.id,
              viewsCount: post.viewsCount,
              forwardsCount: post.forwardsCount,
              reactionsCount: post.reactionsCount,
              commentsCount: post.commentsCount,
              reactions: post.reactions,
            },
          });
          snapshotsCreated += 1;
          if (isSnapshotAtPerformanceAgePoint(post.postDate, new Date()))
            snapshotPostIds.add(existing.id);
        }
        continue;
      }
      if (existing && !metricsChanged && ageSnapshotNeeded) {
        await this.prisma.telegramPostMetricSnapshot.create({
          data: {
            telegramPostId: existing.id,
            viewsCount: post.viewsCount,
            forwardsCount: post.forwardsCount,
            reactionsCount: post.reactionsCount,
            commentsCount: post.commentsCount,
            reactions: post.reactions,
          },
        });
        snapshotsCreated += 1;
        if (isSnapshotAtPerformanceAgePoint(post.postDate, new Date()))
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
        rawMessage: post.rawMessage,
        imageUrls,
      };
      const upserted = existing
        ? await this.prisma.telegramPost.update({
            where: { id: existing.id },
            data,
          })
        : await this.prisma.telegramPost.create({
            data: {
              workspaceId,
              telegramChannelId: channelId,
              telegramMessageId: post.telegramMessageId,
              ...data,
            },
          });
      await this.prisma.telegramPostMetricSnapshot.create({
        data: {
          telegramPostId: upserted.id,
          viewsCount: post.viewsCount,
          forwardsCount: post.forwardsCount,
          reactionsCount: post.reactionsCount,
          commentsCount: post.commentsCount,
          reactions: post.reactions,
        },
      });
      changedPosts += 1;
      snapshotsCreated += 1;
      if (isSnapshotAtPerformanceAgePoint(post.postDate, new Date()))
        snapshotPostIds.add(upserted.id);
      if (existing)
        affectedDays.add(existing.postDate.toISOString().slice(0, 10));
      affectedDays.add(post.postDate.toISOString().slice(0, 10));
    }
    await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
      onProgress,
      progressStep.current,
      progressStep.total,
      `Recalculating daily stats for ${affectedDays.size} affected days`,
    );
    if (affectedDays.size) {
      await this.recalculateDailyStatsFromPosts(channelId, [...affectedDays]);
    }
    if (
      incomingMessageIds.length &&
      typeof this.prisma.$executeRaw === 'function'
    ) {
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE "TelegramManagedPost" managed
        SET "telegramPostId" = post."id"
        FROM "TelegramPost" post
        WHERE managed."telegramPostId" IS NULL
          AND managed."status" = 'PUBLISHED'
          AND managed."telegramChannelId" = ${channelId}
          AND post."telegramChannelId" = managed."telegramChannelId"
          AND post."telegramMessageId" = managed."telegramMessageIds"[1]
          AND post."telegramMessageId" IN (${Prisma.join(incomingMessageIds)})
      `);
    }
    onSnapshotsCreated?.([...snapshotPostIds]);
    if (captureAgeSnapshots) {
      try {
        await recalculateChannelDailyReach(this.prisma, channelId);
      } catch (error) {
        this.logger.warn(
          `Daily reach 24/48/72h recalculation failed for channel=${channelId}: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      }
    }
    return {
      affectedDays: affectedDays.size,
      changedPosts,
      imageUrlsUpdated,
      imageUrlsFailed,
      snapshotsCreated,
    };
  }

  private async recomputeAiPostingPerformance(
    workspaceId: string,
    channelId: string,
    postIds: string[],
  ) {
    if (!postIds.length) return;
    try {
      await recomputeTelegramPostPerformanceForChannel(
        this.prisma,
        workspaceId,
        channelId,
        postIds,
      );
    } catch (error) {
      this.logger.warn(
        `AI Posting performance recalculation failed for channel=${channelId}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  public postMetricsChanged(
    existing: Record<string, any>,
    incoming: Record<string, any>,
  ) {
    const fields = [
      'postDate',
      'text',
      'formattedText',
      'hasMedia',
      'mediaKind',
      'viewsCount',
      'forwardsCount',
      'reactionsCount',
      'commentsCount',
      'reactions',
      'rawMessage',
    ];
    return fields.some(
      (field) =>
        this.metricValue(existing[field]) !== this.metricValue(incoming[field]),
    );
  }

  public hasPermanentImage(value: unknown): value is string[] {
    return (
      Array.isArray(value) &&
      value.some((url) => /^https?:\/\//i.test(String(url)))
    );
  }

  public isTelegramImageKind(value: unknown) {
    return /photo|image/i.test(String(value || ''));
  }

  public metricValue(value: unknown) {
    if (value instanceof Date) return value.toISOString();
    if (value == null) return '';
    if (typeof value === 'object') return JSON.stringify(value);
    if (typeof value === 'symbol') return value.description ?? '';
    if (typeof value === 'function') return value.name;
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'bigint') {
      return value.toString();
    }
    return value ? 'true' : 'false';
  }

  public oldestMessageId(metrics: Array<{ telegramMessageId: string }>) {
    return metrics.reduce<string | null>((oldest, post) => {
      const current = this.toFiniteMessageId(post.telegramMessageId);
      const previous = this.toFiniteMessageId(oldest);
      if (current == null) return oldest;
      if (previous == null || current < previous) return post.telegramMessageId;
      return oldest;
    }, null);
  }

  public toFiniteMessageId(value: unknown) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  public syncOlderPostsMetricsBackfillForWorkspace(
    workspaceId: string,
    channelId: string,
    dto: { telegramUserAccountId?: string; maxPages?: number },
  ) {
    void workspaceId;
    void channelId;
    void dto;
    return Promise.resolve({
      source: 'mtproto',
      syncedPosts: 0,
      pagesFetched: 0,
      skipped: true,
      message:
        'Older posts backfill is disabled because the channel keeps only the latest 50 posts for analytics.',
    });
  }

  public async recalculateDailyStatsFromPosts(
    channelId: string,
    dates: string[],
  ) {
    for (const value of dates) {
      const date = new Date(`${value}T00:00:00.000Z`);
      const nextDate = new Date(date.getTime() + 24 * 3600 * 1000);
      const aggregate = await this.prisma.telegramPost.aggregate({
        where: {
          telegramChannelId: channelId,
          postDate: { gte: date, lt: nextDate },
        },
        _sum: { viewsCount: true, reactionsCount: true, forwardsCount: true },
      });
      await this.prisma.telegramChannelDailyStats.upsert({
        where: {
          telegramChannelId_date: { telegramChannelId: channelId, date },
        },
        create: {
          telegramChannelId: channelId,
          date,
          viewsCount: aggregate._sum.viewsCount ?? 0,
          reactionsCount: aggregate._sum.reactionsCount ?? 0,
          forwardsCount: aggregate._sum.forwardsCount ?? 0,
        },
        update: {
          viewsCount: aggregate._sum.viewsCount ?? 0,
          reactionsCount: aggregate._sum.reactionsCount ?? 0,
          forwardsCount: aggregate._sum.forwardsCount ?? 0,
        },
      });
    }
  }
}
