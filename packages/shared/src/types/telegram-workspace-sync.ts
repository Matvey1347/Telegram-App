export const DEFAULT_TELEGRAM_CHANNEL_POST_SYNC_LIMIT = 50;
export const MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT = 10_000;

export type TelegramWorkspaceSyncSelection = {
  syncIncludePublicInfo: boolean;
  syncIncludeInviteLinks: boolean;
  syncIncludeHistoricalPosts: boolean;
  syncIncludePostMetrics: boolean;
  syncIncludeOlderPosts: boolean;
  syncIncludeChannelStats: boolean;
  syncIncludeManagedPosts: boolean;
  syncIncludeAudienceSnapshot: boolean;
};

export type TelegramWorkspaceManualSyncRequest = {
  selection: TelegramWorkspaceSyncSelection;
};

export type TelegramWorkspaceFullSyncResult = {
  workspaceName: string;
  total: number;
  successful: number;
  failed: number;
  /** Channels of `failed` with a section that failed, not merely limited visibility. */
  channelsWithErrors?: number;
  skipped: number;
  durationMs: number;
  summary: string;
  failures: Array<{
    channelId: string;
    channelTitle: string;
    reason: string;
  }>;
};

/** What a finished sync of one channel tells the person who asked for it. */
export type TelegramChannelSyncOutcome = {
  status: "success" | "partial" | "failed";
  steps: { step: string; status: import("./operations").OperationStatus }[];
  publicInfo: {
    updated: boolean;
    subscribersCount: number | null;
    reason: string | null;
  };
  historical: {
    imported: number;
    updated: number;
    postsUpdated: number;
    inviteLinksScope: string | null;
    inviteLinksFetchedTotal: number;
    inviteLinksExpectedTotal: number;
    inviteLinksMissingTotal: number;
  };
  postsMetricsSync: { syncedPosts: number };
  olderPostsBackfill: { syncedPosts: number };
  channelStatsSync: {
    success: boolean;
    pointsUpserted: number;
    snapshot: {
      normalizedStats: {
        status: string | null;
        period: Record<string, string | number | null> | null;
      };
    } | null;
  };
  managedPosts: number;
};
