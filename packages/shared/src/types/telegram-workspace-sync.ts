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

export type TelegramWorkspaceSyncProgressItem = {
  phase:
    | "channel_started"
    | "channel_progress"
    | "channel_completed"
    | "channel_failed"
    | "channel_skipped";
  channelId: string;
  channelTitle: string;
  message: string;
  stepPhase?: import("./operations").TelegramChannelSyncProgressPhase;
  stageCurrent?: number;
  stageTotal?: number;
  successful: number;
  failed: number;
  skipped: number;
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
