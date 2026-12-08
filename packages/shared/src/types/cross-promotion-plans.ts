import type { TelegramSystemBotPostDraft } from "./telegram-system-bot";
import type { TelegramNativeRescheduleOperation } from "./telegram-managed-posts";
import type { ResolvedEmoji } from "./resolved-emoji";

export type CrossPromotionPlanKind = "DIRECT_MUTUAL" | "OWN_CHANNELS";
export type CrossPromotionPlanStatus =
  | "DRAFT"
  | "SCHEDULED"
  | "ACTIVE"
  | "COMPLETED"
  | "CANCELLED";

export type CrossPromotionTargetInput = {
  telegramChannelId: string;
  promoId?: string | null;
  inviteLinkId: string;
  /** When set, the link was used only in this publishing channel. */
  publisherChannelId?: string;
  /** In-progress form choices. Saved plans store these as separate targets. */
  publisherInviteLinks?: Record<string, { id: string; url: string }>;
};

export type CrossPromotionChannelPlacementInput = {
  telegramChannelId: string;
  telegramAdProductId?: string | null;
  scheduledAt: string;
  deleteAt?: string | null;
  expectedViews?: number | null;
};

/**
 * One side of a direct promotion can contain more than one publication.  This
 * is deliberately separate from a channel: the same channel may occur in
 * several publication items, provided their slots differ.
 */
export type CrossPromotionPublicationItem = {
  id: string;
  post: TelegramSystemBotPostDraft;
  placements: CrossPromotionChannelPlacementInput[];
  /** The promo/link advertised by this item on the partner side. */
  target?: CrossPromotionTargetInput;
};

export type CrossPromotionPlacementPost = TelegramSystemBotPostDraft & {
  iconId?: string | null;
  ownSourcePost?: TelegramSystemBotPostDraft;
  partnerPublicationPost?: TelegramSystemBotPostDraft | null;
  partnerPostSource?: "PROMO" | "CUSTOM";
  publisherPlacements?: CrossPromotionChannelPlacementInput[];
  partnerPlacements?: CrossPromotionChannelPlacementInput[];
  /** Partner posts published in this workspace's channels. */
  publisherPublications?: CrossPromotionPublicationItem[];
  /** This workspace's promos published by the partner. */
  partnerPublications?: CrossPromotionPublicationItem[];
};

export type CreateCrossPromotionPlanPayload = {
  kind: CrossPromotionPlanKind;
  advertiserId?: string | null;
  /** Telegram username supplied for a non-CRM mutual-promotion partner. */
  partnerTelegramUsername?: string | null;
  title: string;
  publisherChannelIds: string[];
  partnerChannelIds: string[];
  targets: CrossPromotionTargetInput[];
  publicationPost: CrossPromotionPlacementPost;
  scheduledAt: string;
  trackingEndsAt?: string | null;
};

export type StartCrossPromotionDirectOperation = {
  clientCommandId: string;
  plan: CreateCrossPromotionPlanPayload;
};

export type CrossPromotionDirectOperationReceipt = {
  id: string;
  planId: string;
};

export type CrossPromotionDirectOperationSummary = CrossPromotionDirectOperationReceipt & {
  title: string | null;
  createdAt: string;
  status: 'PROCESSING' | 'SCHEDULED' | 'VERIFY' | 'FAILED' | 'REMOVED';
  total: number;
  scheduled: number;
};

export type CrossPromotionDirectOperation = CrossPromotionDirectOperationSummary & {
  stages: {
    publicationId: string;
    telegramChannelId: string;
    channelTitle: string | null;
    bookedAt: string;
    phase: 'DRAFT' | 'SCHEDULE' | 'SCHEDULED' | 'VERIFY' | 'FAILED';
    errorCode: string | null;
    publishedAt: string | null;
  }[];
};

export type CrossPromotionRescheduleChange = {
  publicationId: string | null;
  channelId: string;
  postId: string;
  originalScheduledAt: string;
  scheduledAt: string;
  expectedRevision: string;
};

export type CrossPromotionRescheduleCommand = {
  clientCommandId: string;
  expectedPlanRevision: string;
  changes: CrossPromotionRescheduleChange[];
};

export type CrossPromotionLocalRescheduleReceipt = CrossPromotionRescheduleCommand & {
  id: string;
  planId: string;
  status: 'SUCCESS';
  acceptedAt: string;
  updatedAt: string;
  resultPlanRevision: string;
  results: Array<CrossPromotionRescheduleChange & { resultRevision: string; sourceId: string }>;
};

export type CrossPromotionNativeRescheduleOperation = Pick<CrossPromotionRescheduleCommand, 'clientCommandId' | 'expectedPlanRevision'> & {
  id: string;
  planId: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'UNKNOWN' | 'CANCELLED';
  acceptedAt: string;
  updatedAt: string;
  total: number;
  succeeded: number;
  canCancel: boolean;
  changes?: CrossPromotionRescheduleChange[];
  localResults?: CrossPromotionLocalRescheduleReceipt['results'];
  localResultPlanRevision?: string;
  items?: TelegramNativeRescheduleOperation[];
};

export type UpdateCrossPromotionPlanDetails = Pick<
  CreateCrossPromotionPlanPayload,
  "title" | "advertiserId" | "partnerTelegramUsername"
> & { targets?: CrossPromotionTargetInput[]; iconId?: string | null };

export type CrossPromotionSchedulingProgress = {
  phase: "VALIDATING" | "DELETING" | "SCHEDULING" | "SAVING" | "ROLLING_BACK";
  message: string;
  telegramChannelId?: string;
  success?: boolean;
};

export type CrossPromotionPlan = CreateCrossPromotionPlanPayload & {
  id: string;
  nextDueAt?: string | null;
  iconPresentation: ResolvedEmoji | null;
  advertiser?: {
    id: string;
    displayName: string;
    telegramUsername: string | null;
    photoUrl: string | null;
  } | null;
  status: CrossPromotionPlanStatus;
  lastError?: string | null;
  placementPostIds: Array<{
    telegramChannelId: string;
    managedPostId: string;
    postGroupId?: string | null;
    publicationId?: string | null;
    /** True only after Telegram confirmed a message for this delivery. */
    isPublishedInTelegram?: boolean;
    schedule?: { mode: "LOCAL" | "TELEGRAM_NATIVE"; scheduledAt: string; updatedAt: string };
    publication?: { publishedAt: string; updatedAt: string; messageIds: string[] };
  }>;
  baselineTargetCounters: Array<{
    inviteLinkId: string;
    joinedCount: number;
    requestedCount: number;
  }>;
  baselinePublisherSubscribers: Array<{
    telegramChannelId: string;
    subscribersCount: number | null;
  }>;
  targetResults: Array<{
    telegramChannelId: string;
    publisherChannelId?: string;
    inviteLinkId: string;
    title: string;
    photoUrl: string | null;
    promoId: string | null;
    promoTitle: string;
    promoIconPresentation: ResolvedEmoji | null;
    inviteLinkUrl: string;
    inviteLinkTotalJoinedCount: number;
    inviteLinkTotalRequestedCount: number;
    /** Verified current link counters, including arrivals after placement. */
    currentJoinedCount?: number | null;
    currentRequestedCount?: number | null;
    /** Maximum observed pending requests on this link (not a lifetime estimate). */
    peakRequestedCount?: number | null;
    joinedCount: number;
    requestedCount: number;
  }>;
  publisherResults: Array<{
    telegramChannelId: string;
    title: string;
    photoUrl: string | null;
    subscribersLost: number | null;
    postViews: number | null;
    postReactions: number | null;
  }>;
  partnerResults: Array<{
    telegramChannelId: string;
    title: string;
    photoUrl: string | null;
  }>;
  createdAt: string;
  updatedAt: string;
};
