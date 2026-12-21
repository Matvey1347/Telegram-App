import type {
  SyncOperationResult,
  StructuredApiError,
  TelegramChannelAccessMode,
  EntityAssignment,
  ResolvedEmoji,
  WorkspaceMember,
} from "../core";
import type {
  TelegramChannelAudience,
  TelegramChannelFinancialSummary,
} from "./telegram-channel-analytics";
import type {
  TelegramChannelAudienceTrend,
  TelegramChannelAiPostingSummary,
  TelegramChannelTrafficAttributionPreview,
  TelegramChannelSystemBotConnection,
  TelegramPublishingCapabilities,
  TelegramPendingJoinRequestsCount,
  TelegramChannelAvatarEmojiState,
  DisplayMoney,
} from "@telegram-system/shared";

export type TelegramChannelAdAnalysisStatus =
  | "NEW"
  | "APPROVED"
  | "REJECTED"
  | "WATCH_LATER"
  | "BLACKLIST"
  | "TESTED";
export type TelegramChannelAdAnalysis = {
  id: string;
  workspaceId: string;
  telegramChannelId: string;
  assignedMemberId?: string | null;
  assignedMember?: WorkspaceMember | null;
  analyzedAt: string;
  status: TelegramChannelAdAnalysisStatus;
  verdict?: string | null;
  price?: number | string | null;
  currency: string;
  avgViews?: number | null;
  avgReactions?: number | null;
  avgForwards?: number | null;
  postsCount?: number | null;
  cpm?: number | string | null;
  reasonTags: string[];
  reasonSummary?: string | null;
  notes?: string | null;
  nextReviewAt?: string | null;
  createdAt: string;
  updatedAt: string;
  warning?: string | null;
};
export type TelegramChannelAdAnalysisPayload = {
  analyzedAt: string;
  status: "APPROVED" | "REJECTED";
  price?: number;
  currency?: string;
  notes?: string;
  postLimit?: number;
  assignedMemberId?: string | null;
};
export type TelegramChannelAdminLink = {
  id: string;
  telegramUserAccountIntegrationId: string;
  telegramUserAccountIntegration?: {
    id: string;
    username?: string;
    firstName?: string;
    lastName?: string;
    photoUrl?: string;
  };
};
export type TelegramChannelTimePost = {
  id: string;
  title: string;
  time: string;
  position?: number;
  iconId?: string | null;
  iconPresentation?: ResolvedEmoji | null;
};
export type TelegramChannel = EntityAssignment & TelegramChannelAvatarEmojiState & {
  id: string;
  title: string;
  organicBotPublicationNotificationsEnabled?: boolean;
  username?: string;
  telegramChatId?: string;
  telegramAccessHash?: string | null;
  accessMode?: TelegramChannelAccessMode;
  requiresJoinRequest?: boolean;
  lastEntityResolvedAt?: string | null;
  inviteLink?: string;
  description?: string;
  shortDescription?: string | null;
  tgStatUrl?: string | null;
  publicInviteLinkId?: string | null;
  presentationIconId?: string | null;
  presentationIconPresentation?: ResolvedEmoji | null;
  defaultInviteLinkId?: string | null;
  botInviteLinkId?: string | null;
  broadcastInviteLinkId?: string | null;
  audienceTransferInviteLinkId?: string | null;
  folderDefaultInviteLinkIds?: string[];
  mutualPromotionInviteLinkIds?: string[];
  language?: string;
  niche?: string;
  currentSubscribersCount?: number;
  activeSubscribersWindow?: number;
  postSyncLimit?: number;
  knownFakeSubscribersCount?: number;
  ownViewsPerPost?: number;
  ownReactionsPerPost?: number;
  kpiCurrency?: string;
  adBaseCpm?: number | string | null;
  internalCpm?: number | string | null;
  adBaseCurrency?: string;
  subscriberBaseQuality?: string | null;
  dataQualityNotes?: string | null;
  targetCpaFrom?: number | string | null;
  targetCpa?: number | string | null;
  acceptableCpaFrom?: number | string | null;
  acceptableCpa?: number | string | null;
  stopCpaFrom?: number | string | null;
  stopCpa?: number | string | null;
  acquisitionType?: "CREATED" | "PURCHASED";
  postsSyncFrom?: string | null;
  inviteLinksSyncFrom?: string | null;
  purchaseTransactionId?: string | null;
  purchaseTransaction?: {
    id: string;
    amount: number | string;
    currency: string;
    amountInPrimaryCurrency: number | string;
    date: string;
    description?: string | null;
    account?: {
      id: string;
      name: string;
    } | null;
  } | null;
  photoUrl?: string;
  sourceType?: string;
  lastPublicSyncedAt?: string;
  autoSyncEnabled?: boolean;
  sourceHealth?: import("@telegram-system/shared").TelegramChannelSourcesHealth;
  syncIncludePublicInfo?: boolean;
  syncIncludeInviteLinks?: boolean;
  syncIncludeHistoricalPosts?: boolean;
  syncIncludePostMetrics?: boolean;
  syncIncludeOlderPosts?: boolean;
  syncIncludeChannelStats?: boolean;
  syncIncludeManagedPosts?: boolean;
  syncIncludeAudienceSnapshot?: boolean;
  adminLinks?: TelegramChannelAdminLink[];
  timePosts?: TelegramChannelTimePost[];
  isActive: boolean;
  archivedAt?: string | null;
  preview?: {
    audience: Pick<
      TelegramChannelAudience,
      | "subscribersCount"
      | "activeSubscribersEstimate"
      | "paidActiveSubscribersEstimate"
      | "viewRate"
      | "reactionRate"
      | "dataQuality"
      | "dataQualityReason"
      | "dataQualityWarning"
      | "rawViewRate"
      | "subscriberBaseQuality"
      | "hasExternalTrafficAnomaly"
      | "hasSubscriberBasePollution"
      | "postsWindow"
    > & Partial<Pick<TelegramChannelAudience, "avgViewsAdjusted">>;
    audienceTrend?: TelegramChannelAudienceTrend | null;
    hasPublicationSchedule?: boolean;
    financialSummary: TelegramChannelFinancialSummary;
    displayAssetEconomics?: TelegramChannelFinancialSummary["assetEconomics"];
    displayAdBaseCpm?: DisplayMoney | null;
    trafficAttribution?: TelegramChannelTrafficAttributionPreview | null;
    bookingSchedule?: {
      futureScheduledTotal: number;
      draftTotal: number;
      aiPosting?: TelegramChannelAiPostingSummary;
      pendingJoinRequests: TelegramPendingJoinRequestsCount;
      lastScheduledAt: string | null;
      nextAvailableDate?: string | null;
      bookedThroughDate?: string | null;
    };
    sourcesCount: number;
    canPostMessages?: boolean;
    systemBotConnection?: TelegramChannelSystemBotConnection;
    adAnalysis?: {
      latest?: TelegramChannelAdAnalysis | null;
      historyCount: number;
      metrics?: {
        avgViews?: number | null;
        avgReactions?: number | null;
        avgForwards?: number | null;
        postsCount?: number | null;
        cpm?: number | string | null;
      };
    };
  };
};

export type TelegramChannelSelectOption = {
  id: string;
  title: string;
  username?: string;
  telegramChatId?: string;
  photoUrl?: string;
  avatarPresentation?: import('@telegram-system/shared').ResolvedEmoji | null;
  presentationIconPresentation?: import('@telegram-system/shared').ResolvedEmoji | null;
  currentSubscribersCount?: number;
  ownViewsPerPost?: number;
  isActive: boolean;
  adminLinks?: Array<{
    id: string;
    telegramUserAccountIntegrationId: string;
  }>;
  timePosts?: TelegramChannelTimePost[];
  canPostMessages: boolean;
  publishingCapabilities: TelegramPublishingCapabilities;
};

export type TelegramChannelListResponse = {
  items: TelegramChannel[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
  counts: { active: number; archived: number };
};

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

export type TelegramChannelImportPayload = {
  input?: string;
  username?: string;
  telegramAccountId?: string;
  acquisitionType?: "CREATED" | "PURCHASED";
  postsSyncFrom?: string | null;
  inviteLinksSyncFrom?: string | null;
  purchaseTransactionId?: string | null;
};

export type TelegramChannelBatchImportResult = {
  channels: TelegramChannel[];
  failures: Array<{ input: string; error: string }>;
};

export type TelegramAccountChannelImportItem = {
  telegramChannelId: string;
  acquisitionType?: "CREATED" | "PURCHASED";
  postsSyncFrom?: string | null;
  inviteLinksSyncFrom?: string | null;
};

export type ApiErrorPayload = StructuredApiError;
