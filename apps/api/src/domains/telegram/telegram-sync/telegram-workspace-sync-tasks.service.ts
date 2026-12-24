import { Injectable, Logger } from '@nestjs/common';
import { TelegramAdPlacementStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramPostMetricsService } from '../telegram-channels/telegram-post-metrics.service';
import { TelegramBroadcastStatsService } from '../telegram-channels/telegram-broadcast-stats.service';
import { ApplicationLoggerService } from '../../operations/application-logs/application-logger.service';

@Injectable()
export class TelegramWorkspaceSyncTasksService {
  private readonly logger = new Logger(TelegramWorkspaceSyncTasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramPostMetricsService: TelegramPostMetricsService,
    private readonly telegramBroadcastStatsService: TelegramBroadcastStatsService,
    private readonly applicationLogger: ApplicationLoggerService,
  ) {}

  async syncPostMetricsForWorkspace(workspaceId: string) {
    const startedAt = Date.now();
    const selection = await this.postMetricsChannelSelection(workspaceId);
    const channels = selection.eligible;
    let synced = 0;
    let failed = 0;
    let postsFetched = 0;
    let postsChanged = 0;
    let snapshotsCreated = 0;
    let dailyStatsRecalculated = 0;
    for (const channel of channels) {
      try {
        const result =
          await this.telegramPostMetricsService.syncPostsMetricsForWorkspace(
            workspaceId,
            channel.id,
            {
              postLimit: 100,
              captureAgeSnapshots: true,
              telegramUserAccountId:
                channel.adminLinks[0]?.telegramUserAccountIntegrationId,
            },
          );
        synced += 1;
        postsFetched += result.syncedPosts;
        postsChanged += result.changedPosts;
        snapshotsCreated += result.snapshotsCreated;
        dailyStatsRecalculated += result.affectedDays;
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `Post metrics sync failed for channel=${channel.id}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
    return {
      summary: `Synced post metrics for ${synced}/${channels.length} eligible channels (auto-sync skipped ${selection.autoSyncDisabled}, selection skipped ${selection.selectionDisabled})${
        failed ? `, ${failed} failed` : ''
      }.`,
    };
  }

  async syncBroadcastStatsForWorkspace(workspaceId: string) {
    const startedAt = Date.now();
    const channels = await this.broadcastStatsChannels(workspaceId);
    let synced = 0;
    let failed = 0;
    for (const channel of channels) {
      try {
        const link = channel.adminLinks[0];
        if (!link) continue;
        await this.telegramBroadcastStatsService.syncBroadcastStatsForWorkspace(
          workspaceId,
          channel.id,
          link.telegramUserAccountIntegrationId,
        );
        synced += 1;
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `Broadcast stats sync failed for channel=${channel.id}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
    return {
      summary: `Synced broadcast stats for ${synced}/${channels.length} channels${
        failed ? `, ${failed} failed` : ''
      }.`,
    };
  }

  private async postMetricsChannelSelection(workspaceId: string) {
    const now = new Date();
    const observationStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.telegramChannel.findMany({
      where: {
        workspaceId,
        isActive: true,
        adminLinks: {
          some: {
            telegramUserAccountIntegration: {
              isActive: true,
              status: 'connected',
            },
          },
        },
      },
      select: {
        id: true,
        autoSyncEnabled: true,
        syncIncludePostMetrics: true,
        adminLinks: {
          where: {
            telegramUserAccountIntegration: {
              isActive: true,
              status: 'connected',
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { telegramUserAccountIntegrationId: true },
        },
        _count: {
          select: {
            adSalePlacements: {
              where: {
                workspaceId,
                deletedAt: null,
                OR: [
                  { status: TelegramAdPlacementStatus.PUBLISHED },
                  {
                    status: TelegramAdPlacementStatus.COMPLETED,
                    publishedAt: { gte: observationStart, lte: now },
                  },
                ],
              },
            },
          },
        },
      },
    });
    return {
      eligible: rows.filter(
        (row) =>
          row.autoSyncEnabled &&
          (row.syncIncludePostMetrics || row._count.adSalePlacements > 0),
      ),
      autoSyncDisabled: rows.filter((row) => !row.autoSyncEnabled).length,
      selectionDisabled: rows.filter(
        (row) =>
          row.autoSyncEnabled &&
          !row.syncIncludePostMetrics &&
          row._count.adSalePlacements === 0,
      ).length,
    };
  }

  private broadcastStatsChannels(workspaceId: string) {
    return this.prisma.telegramChannel.findMany({
      where: {
        workspaceId,
        isActive: true,
        autoSyncEnabled: true,
        syncIncludeChannelStats: true,
        adminLinks: {
          some: {
            telegramUserAccountIntegration: {
              isActive: true,
              status: 'connected',
            },
          },
        },
      },
      select: {
        id: true,
        adminLinks: {
          where: {
            telegramUserAccountIntegration: {
              isActive: true,
              status: 'connected',
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { telegramUserAccountIntegrationId: true },
        },
      },
    });
  }
}
