import type { SyncOperationResult } from "../core";

export type TelegramSyncResult = SyncOperationResult & {
  publicInfo?: Record<string, unknown>;
  historical?: Record<string, unknown>;
  postsMetricsSync?: Record<string, unknown>;
  olderPostsBackfill?: Record<string, unknown>;
  channelStatsSync?: Record<string, unknown>;
  managedPostsSync?: Record<string, unknown> | null;
  audienceSnapshot?: Record<string, unknown> | null;
};

export type TelegramChannelSyncSelection = {
  syncIncludePublicInfo: boolean;
  syncIncludeInviteLinks: boolean;
  syncIncludeHistoricalPosts: boolean;
  syncIncludePostMetrics: boolean;
  syncIncludeOlderPosts: boolean;
  syncIncludeChannelStats: boolean;
  syncIncludeManagedPosts: boolean;
  syncIncludeAudienceSnapshot: boolean;
};

export type TelegramChannelSyncNowPayload =
  Partial<TelegramChannelSyncSelection> & {
    telegramUserAccountId?: string;
    saveSelection?: boolean;
    postLimit?: number;
  };
