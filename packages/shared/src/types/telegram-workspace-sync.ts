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
  skipped: number;
  durationMs: number;
  summary: string;
  failures: Array<{
    channelId: string;
    channelTitle: string;
    reason: string;
  }>;
};

/** Initial durable manual-sync scope: public channel identity/counters only. */
export type TelegramManualSyncAdmission = {
  clientCommandId: string;
  scope: "WORKSPACE" | "CHANNEL";
  channelId?: string;
  telegramUserAccountId?: string;
};

export type TelegramManualSyncTargetStatus =
  | "PENDING" | "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED" | "CANCELLED";

export type TelegramManualSyncTarget = {
  id: string;
  channelId: string;
  channelTitle: string;
  status: TelegramManualSyncTargetStatus;
  subscribersCount: number | null;
  reason: string | null;
};

export type TelegramManualSyncOperationSummary = {
  id: string;
  clientCommandId: string;
  scope: TelegramManualSyncAdmission["scope"];
  channelId: string | null;
  acceptedAt: string;
  updatedAt: string;
  status: TelegramManualSyncTargetStatus;
  total: number;
  completed: number;
  successful: number;
  partial: number;
  failed: number;
  cancelled: number;
  active: boolean;
};

export type TelegramManualSyncOperation = TelegramManualSyncOperationSummary & {
  targets: TelegramManualSyncTarget[];
};
