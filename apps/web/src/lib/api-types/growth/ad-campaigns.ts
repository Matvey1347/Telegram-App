import type { AdCampaignAnalyticsFields, AdCampaignAdmissionViewAnalytics, AdCampaignFunnel, CreativeVerdict, AdCampaignBottleneck, AdCampaignLinkFunnel } from "./ad-campaign-analytics";
export type * from "./ad-campaign-analytics";
import type { AdCampaignResultMoney, CampaignInviteWindow } from "@telegram-system/shared";
import type { Currency, Icon, ResolvedEmoji, WorkspaceMember } from "../core";
import type { TelegramChannel } from "../telegram/telegram-channels";
import type {
  TelegramInviteLink,
  AdCampaignInviteLinkHistory,
} from "../telegram/telegram-invite-links";
import type { AdHypothesisStatus } from "./ad-hypotheses";
import type { TelegramPostButtonRows } from "@telegram-system/shared";
import type { TelegramPostMediaItem } from "@telegram-system/shared";

export type Promo = {
  id: string;
  /** Absent for client promos: they are not tied to one of our channels. */
  telegramChannelId?: string | null;
  iconId?: string | null;
  icon?: Icon | null;
  iconPresentation?: ResolvedEmoji | null;
  assignedMemberId?: string | null;
  /** Creative from the creatives encyclopedia this campaign ran; drives the creative verdict. */
  workspaceCreativeId?: string | null;
  assignedMember?: WorkspaceMember | null;
  title: string;
  previewText?: string | null;
  previewImageUrl?: string | null;
  text?: string;
  plainText?: string | null;
  formattedHtml?: string | null;
  imageData?: string;
  imageUrls?: string[];
  mediaItems?: TelegramPostMediaItem[];
  buttonRows?: TelegramPostButtonRows;
  /** Why a promo has no post; null for an older one and for one with a post. */
  postPlan?: "LATER" | "NONE" | null;
  defaultInviteLinkId?: string | null;
  defaultInviteLink?: TelegramInviteLink | null;
  status: "draft" | "active" | "archived";
  archivedAt?: string | null;
  isClient?: boolean;
  /** A «Заливы» creative and the types of audience it is for. */
  isLeads?: boolean;
  leadTypes?: string[];
  /** The CRM client a client promo is made for; its avatar stands on the card. */
  advertiserId?: string | null;
  advertiser?: { id: string; displayName: string; photoUrl?: string | null } | null;
  telegramChannel?: TelegramChannel | null;
  createdByUser?: { id: string; name?: string | null } | null;
};
export type AdvertisingChannel = {
  id: string;
  selectionId?: string;
  kind?: "person" | "legacy_channel";
  title: string;
  telegramUrl?: string;
  username?: string;
  contactInfo?: string;
  notes?: string;
  imageUrl?: string;
  subscribersCount?: number;
  channelTags?: string[];
  createdAt?: string;
  updatedAt?: string;
};
export type ImportedTelegramSource = TelegramChannel | AdvertisingChannel;
type CampaignAdvertisingSource = ImportedTelegramSource & {
  selectionId?: string;
  sourceKind?: "person" | "own_channel" | "external_channel";
  kind?: AdvertisingChannel["kind"] | "own_channel" | "external_channel";
};
export type AdCampaignHypothesisLink = {
  id: string;
  hypothesis: { id: string; name: string; status: AdHypothesisStatus };
};
export type AdCampaignInviteLinkRefreshResult = {
  campaignId: string;
  totalLinks: number;
  refreshedLinks: number;
  failedLinks: Array<{
    telegramChannelId: string;
    url: string;
    message: string;
  }>;
  /** Links whose period metrics Telegram did not confirm. */
  failedWindows?: string[];
};
export type AdCampaignInviteLinkRefreshProgress = {
  telegramChannelId: string;
  url: string;
  status: "refreshed" | "failed";
  message: string;
};
export type AdCampaign = AdCampaignAnalyticsFields & {
  id: string;
  title: string;
  status?: string;
  telegramChannelId: string;
  ownTelegramChannelId?: string;
  promoId?: string | null;
  promoIds?: string[];
  telegramInviteLinkId?: string | null;
  inviteLinkIds?: string[];
  inviteLinkWindows?: CampaignInviteWindow[];
  periodCountsUnavailable?: boolean;
  accountId?: string;
  telegramChannel?: TelegramChannel;
  promo?: Promo | null;
  promos?: Promo[];
  telegramInviteLink?: TelegramInviteLink | null;
  inviteLinks?: TelegramInviteLink[];
  advertisingChannels: CampaignAdvertisingSource[];
  price: number;
  costAmount?: number;
  resultMoney?: AdCampaignResultMoney;
  exchangeRateToPrimary: number;
  priceInPrimaryCurrency: number;
  currency: Currency;
  placementDate?: string;
  startedAt?: string;
  createdAt?: string;
  endedAt?: string;
  joinedCount: number;
  leftCount?: number;
  netGrowthCount?: number;
  sourcePostViews?: number | null;
  sourcePostUrl?: string | null;
  notes?: string;
  customTitleTemplate?: string | null;
  isMixedAttribution?: boolean;
  assignedMemberId?: string | null;
  assignedMember?: WorkspaceMember | null;
  hypothesisLinks?: AdCampaignHypothesisLink[];
  inviteLinkHistory?: AdCampaignInviteLinkHistory | null;
  inviteLinkHistorySummary?: AdCampaignInviteLinkHistory["summary"] | null;
  /** Of everyone who subscribed through the links, how many left; null while nobody subscribed. */
  unsubscribes?: { subscribed: number; left: number; percent: number } | null;
  admissionViewAnalytics?: AdCampaignAdmissionViewAnalytics | null;
  analytics?: {
    joinedCount: number | null;
    requestedCount?: number | null;
    attributedCount?: number | null;
    leftCount: number;
    netGrowth: number;
    costPerJoinedSubscriber?: number | null;
    costPerNetSubscriber?: number | null;
    funnel?: AdCampaignFunnel | null;
    creativeVerdict?: CreativeVerdict | null;
    bottleneck?: AdCampaignBottleneck | null;
    linkFunnels?: AdCampaignLinkFunnel[];
  };
};
