import type { TelegramBroadcastStatsService } from './telegram-broadcast-stats.service';
import type { TelegramChannelHistoricalSyncService } from './telegram-channel-historical-sync.service';
import type { TelegramPostMetricsService } from './telegram-post-metrics.service';

export type InitialImportBackfillParams = {
  userId: string;
  workspaceId: string;
  channelId: string;
  accountId: string;
};
export type InitialImportStatsExecution = NonNullable<
  Parameters<TelegramBroadcastStatsService['syncBroadcastStatsForWorkspace']>[3]
>;

const INITIAL_POST_LIMIT = 50;
const OLDER_POST_MAX_PAGES = 5;

export function initialImportBackfillStages(
  historical: TelegramChannelHistoricalSyncService,
  metrics: TelegramPostMetricsService,
  stats: TelegramBroadcastStatsService,
  params: InitialImportBackfillParams,
  statsExecution?: InitialImportStatsExecution,
  expectedChatId?: string,
) {
  return {
    HISTORY: () =>
      historical.syncHistorical(params.userId, params.channelId, {
        telegramUserAccountId: params.accountId,
        syncInviteLinks: true,
        syncPosts: true,
        postLimit: INITIAL_POST_LIMIT,
      }),
    METRICS: () =>
      metrics.syncPostsMetricsForWorkspace(
        params.workspaceId,
        params.channelId,
        {
          telegramUserAccountId: params.accountId,
          postLimit: INITIAL_POST_LIMIT,
        },
      ),
    OLDER_METRICS: () =>
      metrics.syncOlderPostsMetricsBackfillForWorkspace(
        params.workspaceId,
        params.channelId,
        {
          telegramUserAccountId: params.accountId,
          maxPages: OLDER_POST_MAX_PAGES,
        },
      ),
    BROADCAST_STATS: () =>
      statsExecution
        ? stats.syncBroadcastStatsForWorkspace(
            params.workspaceId,
            params.channelId,
            params.accountId,
            statsExecution,
            expectedChatId,
          )
        : stats.syncBroadcastStatsForWorkspace(
            params.workspaceId,
            params.channelId,
            params.accountId,
          ),
  };
}
