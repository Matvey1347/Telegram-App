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

/** Each selected section is fenced and checkpointed independently. */
export type TelegramManualSyncStage = "PUBLIC_INFO" | "BROADCAST_STATS" | "POST_METRICS" | "OLDER_METRICS" | "HISTORICAL_POSTS" | "AUDIENCE_SNAPSHOT" | "INVITE_LINKS" | "MANAGED_POSTS";
export type TelegramManualSyncSection = TelegramManualSyncStage | "PUBLIC_INFO_AND_STATS" | "SELECTION";
export type TelegramManualSyncAdmission = {
  clientCommandId: string;
  scope: "WORKSPACE" | "CHANNEL";
  section?: TelegramManualSyncSection;
  sections?: TelegramManualSyncStage[];
  channelId?: string;
  telegramUserAccountId?: string;
  saveSelection?: boolean;
  postLimit?: number;
};

export type TelegramManualSyncTargetStatus =
  | "PENDING" | "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED" | "CANCELLED";

export type TelegramManualSyncTarget = {
  id: string;
  channelId: string;
  channelTitle: string;
  section?: TelegramManualSyncStage;
  status: TelegramManualSyncTargetStatus;
  subscribersCount: number | null;
  pointsUpserted?: number | null;
  processedPosts?: number | null;
  processedLinks?: number | null;
  importedLinks?: number | null;
  updatedLinks?: number | null;
  missingLinks?: number | null;
  changedPosts?: number | null;
  snapshotsCreated?: number | null;
  imageUrlsFailed?: number | null;
  reason: string | null;
};

export type TelegramManualSyncOperationSummary = {
  id: string;
  clientCommandId: string;
  scope: TelegramManualSyncAdmission["scope"];
  section: TelegramManualSyncSection;
  sections?: TelegramManualSyncStage[];
  channelId: string | null;
  saveSelection?: boolean;
  postLimit?: number;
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
