import type { TelegramSystemBotPostDraft } from "./telegram-system-bot";
import type { ResolvedEmoji } from "./resolved-emoji";
import type { WorkspaceJobSummary } from "./workspace-jobs";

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
  targets: CrossPromotionTargetInput[];
  publicationPost: CrossPromotionPlacementPost;
  scheduledAt: string;
  trackingEndsAt?: string | null;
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
  /** Historical partner channels retained for existing promotions. */
  partnerChannelIds: string[];
  nextDueAt?: string | null;
  iconPresentation: ResolvedEmoji | null;
  advertiser?: {
    id: string;
    displayName: string;
    telegramUsername: string | null;
    photoUrl: string | null;
  } | null;
  status: CrossPromotionPlanStatus;
  /** Addition timed out and needs Telegram reconciliation before retry. */
  additionInterrupted?: boolean;
  lastError?: string | null;
  /** The job working on this plan now, for every member who can open it. */
  activeJob: WorkspaceJobSummary | null;
  placementPostIds: Array<{
    telegramChannelId: string;
    managedPostId: string;
    postGroupId?: string | null;
    publicationId?: string | null;
    /** True only after Telegram confirmed a message for this delivery. */
    isPublishedInTelegram?: boolean;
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

/** PATCH cross-promotion-plans/:id/publications/:publicationId/times */
export type CrossPromotionPublicationTimesMoveRequest = {
  /** The time the publication shows now (ISO); channels at another time are left alone. */
  from: string;
  /** The new time (ISO), more than ten minutes ahead; kept in whole seconds. */
  to: string;
};

/** One slot of a save report: a channel's post of one publication. */
export type CrossPromotionSaveReportSlot = {
  publicationId: string;
  telegramChannelId: string;
  managedPostId: string;
};

/**
 * What Telegram confirmed for the unsent slots of a save (`PATCH :id`): the
 * plan records only confirmed changes; `failed` slots keep their previous
 * time or content and need a retry. `action` is absent on a failed removal.
 */
export type CrossPromotionSaveReport = {
  removed?: CrossPromotionSaveReportSlot[];
  moved?: CrossPromotionSaveReportSlot[];
  edited?: CrossPromotionSaveReportSlot[];
  failed: Array<
    CrossPromotionSaveReportSlot & {
      action?: "move" | "edit";
      error: string;
    }
  >;
};

/** The move of one channel's post. MOVED: Telegram shows the new time; PENDING: still converging. */
export type CrossPromotionPublicationChannelMove = {
  telegramChannelId: string;
  managedPostId: string;
  state: "MOVED" | "PENDING" | "REFUSED";
  /** The time Telegram shows for the whole post, if known. */
  scheduledAt: string | null;
  targetAt: string;
  /** Why the move does not progress (Telegram's refusal), if any. */
  error: string | null;
};

/** Public 409 details for a move with one or more refused channels. */
export type CrossPromotionMoveConflictDetails = {
  channels: Pick<CrossPromotionPublicationChannelMove, "telegramChannelId" | "managedPostId" | "state">[];
};

/** Successful time change (HTTP 200). */
export type CrossPromotionPublicationTimesMoveResponse = {
  plan: CrossPromotionPlan;
  channels: CrossPromotionPublicationChannelMove[];
};
