import type { ResolvedEmoji } from "./resolved-emoji";
import type { DisplayMoney } from "./display-money";
import type { TelegramAdvertisedChannel } from "./telegram-ad-sales";

export type TelegramPublicationSlotKind = "CONTENT" | "AD";

export type TelegramPublicationScheduleSelectionMode = "FULL" | "SUBSET";

export type TelegramPublicationScheduleSlot = {
  id: string;
  scheduleId: string;
  title: string;
  kind: TelegramPublicationSlotKind;
  time: string;
  position: number;
  isActive: boolean;
  isOptional: boolean;
  /** An advertising slot kept for mutual promotion. */
  isForVp?: boolean;
  iconPresentation: ResolvedEmoji | null;
};

export type TelegramPublicationSchedule = {
  id: string;
  name: string;
  iconId: string | null;
  iconPresentation: ResolvedEmoji | null;
  /** The timezone used to present `slots[].time`. Slot times are stored in UTC. */
  timezone: string;
  isDefault: boolean;
  slots: TelegramPublicationScheduleSlot[];
  assignedChannelsCount: number;
  assignedChannelIds: string[];
  createdAt: string;
  updatedAt: string;
};

export type TelegramChannelPublicationScheduleAssignment = {
  id: string;
  channelId: string;
  scheduleId: string;
  selectionMode: TelegramPublicationScheduleSelectionMode;
  selectedSlotIds: string[];
  schedule: TelegramPublicationSchedule;
  updatedAt: string;
};

export type TelegramPublicationScheduleInput = {
  name: string;
  iconId?: string | null;
  isDefault?: boolean;
  slots: Array<{
    id?: string;
    title: string;
    kind: TelegramPublicationSlotKind;
    time: string;
    position?: number;
    isActive?: boolean;
    isOptional?: boolean;
    isForVp?: boolean;
    iconId?: string | null;
  }>;
};

export type TelegramChannelPublicationScheduleAssignmentInput = {
  scheduleId: string;
  selectionMode: TelegramPublicationScheduleSelectionMode;
  selectedSlotIds?: string[];
};

export type TelegramPublicationSlotOccurrence = {
  slotId: string;
  scheduledAt: string;
  title: string;
  kind: TelegramPublicationSlotKind;
  isOptional?: boolean;
  time: string;
  timezone: string;
  state: "AVAILABLE" | "OCCUPIED" | "PAST";
  postId?: string | null;
  postTitle?: string | null;
  /** An ad is sold for this time. `state` knows only about posts, and a sold ad may have none yet. */
  adSold?: boolean;
  /** An advertising slot kept for mutual promotion. */
  forVp?: boolean;
};

export type TelegramPublicationSlotOccurrencesByChannel = Record<
  string,
  TelegramPublicationSlotOccurrence[]
>;

/** A scheduled publication, including one that does not land on a plan slot. */
export type TelegramPublicationPlanCalendarEvent = {
  id: string;
  channelId: string;
  scheduledAt: string;
  title: string;
  kind: "CONTENT" | "AD" | "VP";
  slotId: string | null;
  adSaleId?: string | null;
  /** Version of the placement shown when an edit starts. */
  placementUpdatedAt?: string;
  /** Agreed deal total when available in the workspace primary currency. */
  dealAmount?: DisplayMoney;
  amountUnspecified?: boolean;
  /** This placement's own agreed price in the workspace primary currency; a multi-channel deal has one per tile. */
  placementAmount?: DisplayMoney;
  /** Channel photo, used to stack the channels of one deal on a single tile. */
  channelAvatarUrl?: string | null;
  /** Channel title, shown next to this placement's share in the deal list. */
  channelTitle?: string | null;
  /** Sum of available observations for the displayed publication placements. */
  observedViews?: number;
  /** Join requests that arrived on the plan's tracked links; absent until observed. */
  observedRequests?: number;
  /** Subscribers who joined after requests were admitted; absent until observed. */
  observedSubscribers?: number;
  crossPromotionPlanId?: string | null;
  /** Publisher deliveries represented by this publication's daily calendar entry. */
  publicationId?: string;
  deliveries?: Array<{ channelId: string; scheduledAt: string; managedPostId?: string }>;
  /** Which day of a multi-day VP this tile is; the views on every tile are the whole VP's. */
  crossPromotionDay?: { index: number; count: number };
  avatarPresentation?: ResolvedEmoji | null;
  avatarUrl?: string | null;
};

export type TelegramPublicationPlanCalendar = {
  scheduleId: string | null;
  channelIds: string[];
  occurrencesByChannel: TelegramPublicationSlotOccurrencesByChannel;
  events: TelegramPublicationPlanCalendarEvent[];
};

/** Who a deal or a VP is made with. */
export type DashboardPartner = { name: string; username: string | null; photoUrl: string | null };

/** One publication of a VP. Its posts in several channels share the id. */
export type DashboardPromotion = {
  id: string;
  partner: DashboardPartner | null;
  /** New members and requests since the start; null before it and when not measured. */
  arrivals: number | null;
};

export type DashboardPublication = {
  id: string;
  channelId: string;
  title: string;
  kind: "AD" | "CONTENT" | "VP";
  status: "SCHEDULED" | "PUBLISHING" | "PUBLISHED";
  at: string;
  /** The planned time of a managed post; it stays when the post comes out a little later. */
  scheduledAt?: string | null;
  /** The post this app manages; null for a message known only from Telegram history. */
  managedPostId: string | null;
  /** VP only. */
  promotion?: DashboardPromotion | null;
  /** VP only: the channel's usual views. */
  expectedViews?: number | null;
};

export type DashboardAdPlacement = {
  id: string;
  channelId: string;
  adSaleId: string;
  title: string;
  /** Whole deal: received at least the agreed sum, or agreed as free. */
  paid: boolean | null;
  hasPost: boolean;
  /** A deal paid per join request; `count` and `unitPrice` are null while not agreed. Null for a placement deal. */
  leads?: { count: number | null; unitPrice: string | null; currency: string; channel?: string | null } | null;
  /** The agreed price of this placement. */
  price?: string | null;
  currency?: string | null;
  partner?: DashboardPartner | null;
  expectedViews?: number | null;
  scheduledAt: string;
  publishedAt: string | null;
  topMinutes: number | null;
  feedHours: number | null;
  permanent: boolean;
  plannedDeleteAt: string | null;
  deletedAt: string | null;
  /** Elapsed minutes until coverage or confirmed deletion. Lookahead ends 48h after the range. */
  actualTopMinutes: number | null;
  projectedTopMinutes: number | null;
  /** Null means the format cannot yet be verified. */
  violation: boolean | null;
  reason: "TOP_SHORT" | "FEED_SHORT" | "UNSYNCED" | "UNPUBLISHED" | "NO_NEXT_POST" | "NO_FORMAT" | null;
  /** What ended a TOP_SHORT top. Null when the ad was deleted first or the reader may not see that post. */
  coveredBy?: Pick<DashboardPublication, "at" | "kind" | "title" | "status"> | null;
};

/** Sales, their tops and VPs come only to a reader with the right: for others such a slot is OCCUPIED without a post. */
export type TelegramDashboardCalendar = {
  adSlotsByChannel: TelegramPublicationSlotOccurrencesByChannel;
  publications: DashboardPublication[];
  placements: DashboardAdPlacement[];
  /** Complete channel sets for visible leads deals, omitted when the read budget is exceeded. */
  dealCompositions?: { adSaleId: string; channelIds: string[]; networkAssignments?: { channelId: string; networkId: string }[] }[];
  /** Advertised channels are shared by placements so their pictures are sent only once. */
  advertisedChannels?: TelegramAdvertisedChannel[];
  /** Ads placed before `from` whose promised time on top still lasts inside the range: one per deal in a channel. */
  carriedTops: { channelId: string; until: string; adSaleId?: string }[];
};

/** The ad on top of a channel at one instant; only its start is needed to warn. */
export type TelegramChannelAdTop = { startedAt: string | null };

/**
 * An ad being sold (`channelId`, `at`) and the post at its exact time, or the first ordinary one inside its hours on top.
 * The title is empty where the reader may not see the post, and missing from an API older than the web app.
 */
export type TelegramPostUnderTop = { channelId: string; at: string; postAt: string; postTitle?: string | null };
