import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { recomputeTelegramPostPerformanceForChannel } from './telegram-post-performance-recompute';
import { missingReachMessageIds } from './telegram-post-reach-due';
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
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { BulkProgressCallback } from './telegram-channels.internal';
import {
  ChannelReadObservation,
  type PostMetricsSyncExecution,
} from './telegram-channel-read-observation';
import {
  type MetricRow,
  readMetricPosts,
  writeMetricRows,
} from './telegram-post-metrics-persistence';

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
    execution?: PostMetricsSyncExecution,
  ) {
    const startedAt = Date.now();
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId, isActive: true },
    });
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
    const observation = await ChannelReadObservation.begin(
      this.prisma,
      { ...channel, workspaceId },
      account,
      execution,
    );
    try {
      const metrics = await this.mtprotoClient.getChannelPostsMetrics({
        ...this.telegramChannelAccessService.accountCredentials(account),
        channel: channelReference,
        ...observation.remoteOptions(),
        messageIds: dto.messageIds,
        postLimit: Math.min(
          MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT,
          Math.max(1, dto.postLimit || this.defaultPostSyncLimit),
        ),
      });
      if (dto.captureAgeSnapshots && !dto.messageIds?.length) {
        const dueIds = await missingReachMessageIds(
          this.prisma,
          workspaceId,
          channelId,
          metrics.map((post) => String(post.telegramMessageId)),
          new Date(),
        );
        for (let offset = 0; offset < dueIds.length; offset += 100) {
          await observation.beforeRemote();
          try {
            metrics.push(
              ...(await this.mtprotoClient.getChannelPostsMetrics({
                ...this.telegramChannelAccessService.accountCredentials(
                  account,
                ),
                channel: channelReference,
                ...observation.remoteOptions(),
                messageIds: dueIds.slice(offset, offset + 100),
              })),
            );
          } catch (error) {
            observation.rethrowRateLimit(error);
            if (execution?.signal?.aborted) throw error;
            this.logger.warn(
              `Reach age-point lookup failed for channel=${channelId}; ordinary metrics will still be saved`,
            );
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
        observation,
      );
      await this.recomputeAiPostingPerformance(
        workspaceId,
        channel.id,
        snapshotPostIds,
        observation,
      );
      const changed =
        persistence.changedPosts > 0 || persistence.snapshotsCreated > 0;
      return await observation.run(async (tx) => {
        if (changed) {
          for (const dataType of [
            TelegramChannelDataType.POSTS,
            TelegramChannelDataType.VIEWS,
            TelegramChannelDataType.REACTIONS,
          ]) {
            await this.sourceAccessService.recordDataSource(
              {
                workspaceId,
                channelId,
                sourceId: account.id,
                sourceType: TelegramSourceType.MTPROTO,
                dataType,
                status: TelegramDataSourceStatus.SUCCESS,
                sourceDisplayName:
                  this.telegramChannelAccessService.sourceDisplayName(account),
                metadata: { syncedPosts: metrics.length },
              },
              tx,
              observation.observedAt,
            );
          }
        }
        const audienceSnapshot = changed
          ? await this.telegramChannelsSupportService.createAudienceSnapshotSafely(
              channelId,
              'sync',
              tx,
            )
          : null;
        const result = {
          source: 'mtproto',
          ...this.telegramChannelCatalogService.syncCutoffMetadata(
            importPolicy,
          ),
          syncedPosts: metrics.length,
          ...persistence,
          audienceSnapshot,
        };
        await observation.checkpoint(
          tx,
          {
            processedPosts: metrics.length,
            changedPosts: persistence.changedPosts,
            snapshotsCreated: persistence.snapshotsCreated,
            imageUrlsUpdated: persistence.imageUrlsUpdated,
            imageUrlsFailed: persistence.imageUrlsFailed,
          },
          true,
        );
        return result;
      });
    } catch (error) {
      observation.rethrowRateLimit(error);
      if (execution) throw error;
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
    metrics: MetricRow[],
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
    observation?: ChannelReadObservation,
  ) {
    metrics = [
      ...new Map(
        metrics.map((post) => [String(post.telegramMessageId), post]),
      ).values(),
    ];
    const affectedDays = new Set<string>();
    const incomingMessageIds = metrics.map((post) =>
      String(post.telegramMessageId),
    );
    // Fetch only the window returned by Telegram. A missing item from this
    // window is not a deleted historical post, so it must not cause every old
    // day in a channel to be recalculated on each sync.
    const persisted = await readMetricPosts(
      this.prisma,
      workspaceId,
      channelId,
      incomingMessageIds,
      observation?.observedAt,
    );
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
        await observation?.beforeRemote();
        try {
          const downloaded =
            await this.mtprotoClient.downloadChannelMessagesMedia({
              ...mediaContext.credentials,
              channel: mediaContext.channel,
              ...observation?.remoteOptions(),
              messageIds: batch.map((post) => String(post.telegramMessageId)),
            });
          await observation?.beforeRemote();
          const supportedMedia = downloaded.filter((item) =>
            isSupportedImmutableMediaMimeType(item.mimeType),
          );
          let persisted = 0;
          try {
            const stored = await this.objectStorage.persistImmutableMedia(
              supportedMedia.map((item) => ({
                bytes: item.buffer,
                mimeType: item.mimeType,
              })),
            );
            supportedMedia.forEach((item, index) => {
              imageUrlsByMessageId.set(item.messageId, [stored.urls[index]]);
              persisted += 1;
            });
          } catch (error) {
            this.logger.warn(
              `Telegram post media batch persistence is retrying individually for channel=${channelId}: ${error instanceof Error ? error.message : 'unknown error'}`,
            );
            for (const item of supportedMedia) {
              try {
                const stored = await this.objectStorage.persistImmutableMedia([
                  { bytes: item.buffer, mimeType: item.mimeType },
                ]);
                if (stored.urls[0]) {
                  imageUrlsByMessageId.set(item.messageId, [stored.urls[0]]);
                  persisted += 1;
                }
              } catch (itemError) {
                this.logger.warn(
                  `Telegram post media persistence failed for channel=${channelId} message=${item.messageId}: ${itemError instanceof Error ? itemError.message : 'unknown error'}`,
                );
              }
            }
          }
          imageUrlsFailed += batch.length - persisted;
        } catch (error) {
          observation?.rethrowRateLimit(error);
          if (observation?.execution?.signal?.aborted) throw error;
          imageUrlsFailed += batch.length;
          this.logger.warn(
            `Telegram post media persistence failed for channel=${channelId}: ${error instanceof Error ? error.message : 'unknown error'}`,
          );
        }
      }
    }
    let changedPosts = 0;
    let imageUrlsUpdated = 0;
    let snapshotsCreated = 0;
    const snapshotPostIds = new Set<string>();
    const writeRows = async (
      db: Prisma.TransactionClient,
      rows: typeof metrics,
      currentRows: typeof persisted,
      offset: number,
    ) => {
      const result = await writeMetricRows({
        db,
        workspaceId,
        channelId,
        rows,
        currentRows,
        imageUrlsByMessageId,
        captureAgeSnapshots,
        observedAt: observation?.observedAt,
        rules: this,
        ...(observation
          ? {}
          : {
              onProgress: (index) =>
                this.telegramChannelsSupportService.notifyDetailedTaskProgress(
                  onProgress,
                  progressStep.current,
                  progressStep.total,
                  `Saved ${index}/${metrics.length} post metrics`,
                ),
            }),
      });
      changedPosts += result.changedPosts;
      imageUrlsUpdated += result.imageUrlsUpdated;
      snapshotsCreated += result.snapshotsCreated;
      for (const postId of result.snapshotPostIds) snapshotPostIds.add(postId);
      const batchAffectedDays = result.batchAffectedDays;
      for (const day of batchAffectedDays) affectedDays.add(day);
      if (!observation)
        await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
          onProgress,
          progressStep.current,
          progressStep.total,
          `Recalculating daily stats for ${affectedDays.size} affected days`,
        );
      if (batchAffectedDays.size) {
        if (observation)
          await this.recalculateDailyStatsFromPosts(
            channelId,
            [...batchAffectedDays],
            db,
          );
        else
          await this.recalculateDailyStatsFromPosts(channelId, [
            ...batchAffectedDays,
          ]);
      }
      const batchMessageIds = rows.map((post) =>
        String(post.telegramMessageId),
      );
      if (batchMessageIds.length && typeof db.$executeRaw === 'function') {
        await db.$executeRaw(Prisma.sql`
        UPDATE "TelegramManagedPost" managed
        SET "telegramPostId" = post."id"
        FROM "TelegramPost" post
        WHERE managed."telegramPostId" IS NULL
          AND managed."status" = 'PUBLISHED'
          AND managed."workspaceId" = ${workspaceId}
          AND managed."telegramChannelId" = ${channelId}
          AND post."telegramChannelId" = managed."telegramChannelId"
          AND post."telegramMessageId" = managed."telegramMessageIds"[1]
          AND post."telegramMessageId" IN (${Prisma.join(batchMessageIds)})
      `);
      }
      if (observation)
        await observation.checkpoint(db, {
          processedPosts: offset + rows.length,
          changedPosts,
          snapshotsCreated,
          imageUrlsUpdated,
          imageUrlsFailed,
        });
    };
    if (observation) {
      const chunkSize = 50;
      for (let offset = 0; offset < metrics.length; offset += chunkSize) {
        if (offset > 0 && offset % 100 === 0)
          await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
            onProgress,
            progressStep.current,
            progressStep.total,
            `Saved ${offset}/${metrics.length} post metrics`,
          );
        const batch = metrics.slice(offset, offset + chunkSize);
        await observation.run(async (tx) => {
          const currentRows = await readMetricPosts(
            tx,
            workspaceId,
            channelId,
            batch.map((post) => String(post.telegramMessageId)),
            observation.observedAt,
          );
          await writeRows(tx, batch, currentRows, offset);
        });
      }
    } else await writeRows(this.prisma, metrics, persisted, 0);
    onSnapshotsCreated?.([...snapshotPostIds]);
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
    observation?: ChannelReadObservation,
  ) {
    if (!postIds.length) return;
    try {
      await recomputeTelegramPostPerformanceForChannel(
        this.prisma,
        workspaceId,
        channelId,
        postIds,
        undefined,
        observation
          ? (write) =>
              observation.run(async (tx) => {
                await write(tx);
                await observation.assertLive(tx);
              })
          : undefined,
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
    db: Prisma.TransactionClient = this.prisma,
  ) {
    for (const value of dates) {
      const date = new Date(`${value}T00:00:00.000Z`);
      const nextDate = new Date(date.getTime() + 24 * 3600 * 1000);
      const aggregate = await db.telegramPost.aggregate({
        where: {
          telegramChannelId: channelId,
          postDate: { gte: date, lt: nextDate },
        },
        _sum: { viewsCount: true, reactionsCount: true, forwardsCount: true },
      });
      await db.telegramChannelDailyStats.upsert({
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
