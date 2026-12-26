import type { TelegramInviteCounterObservation } from "@telegram-system/shared";
import type { MemberSummary } from "../core";
import type { AdCampaign } from "../growth/ad-campaigns";

export type TelegramInviteLink = TelegramInviteCounterObservation & {
  id: string;
  telegramChannelId: string;
  adCampaignId?: string;
  name: string;
  url: string;
  joinedCount: number;
  requestedCount: number;
  lastSyncedAt?: string | null;
  isRevoked: boolean;
  isPublicForChannel?: boolean;
  isDefaultForChannel?: boolean;
  isDefaultForBot?: boolean;
  isDefaultForBroadcast?: boolean;
  isDefaultForAudienceTransfer?: boolean;
  isDefaultForFolders?: boolean;
  isDefaultForMutualPromotion?: boolean;
  expireDate?: string;
  memberLimit?: number;
  createsJoinRequest?: boolean;
  creatorTelegramUserId?: string | null;
  creatorIsSystemBot?: boolean;
  creatorUsername?: string | null;
  creatorFirstName?: string | null;
  creatorLastName?: string | null;
  creatorPhotoUrl?: string | null;
  creatorMatchSource?:
    | "TELEGRAM_USER_ID"
    | "MTPROTO_USERNAME"
    | "MEMBER_USERNAME"
    | "UNRESOLVED"
    | null;
  creatorMember?: MemberSummary | null;
  adCampaign?: Pick<AdCampaign, "id" | "title">;
  history?: TelegramInviteLinkHistory | null;
  /** Joins and leaves recorded from the admin log; unsubscribePercent is null without joins. */
  membership?: {
    joined: number;
    left: number;
    unsubscribePercent: number | null;
  } | null;
};

/** The intentionally small read model used by every invite-link selector. */
export type TelegramInviteLinkOption = Pick<
  TelegramInviteLink,
  | "id"
  | "telegramChannelId"
  | "name"
  | "url"
  | "creatorTelegramUserId"
  | "creatorIsSystemBot"
  | "creatorUsername"
  | "creatorFirstName"
  | "creatorLastName"
  | "creatorPhotoUrl"
  | "isPublicForChannel"
  | "isDefaultForChannel"
  | "isDefaultForBot"
  | "isDefaultForBroadcast"
  | "isDefaultForAudienceTransfer"
  | "isDefaultForFolders"
  | "isDefaultForMutualPromotion"
>;
export type InviteLinkHistoryPoint = {
  syncedAt: string;
  joinedCount: number | null;
  requestedCount: number | null;
  totalAttributed: number | null;
  peakJoinedCount: number;
  drawdownFromPeak: number | null;
  drawdownPercent: number | null;
  isRevoked?: boolean;
};
export type InviteLinkHistorySummary = {
  currentJoinedCount: number | null;
  currentRequestedCount: number | null;
  currentTotalAttributed: number | null;
  peakJoinedCount: number;
  peakRequestedCount: number;
  peakTotalAttributed: number;
  drawdownFromPeak: number;
  drawdownPercent: number;
  hasHighDropoff: boolean;
};
export type TelegramInviteLinkHistory = {
  inviteLink: TelegramInviteLink;
  points: InviteLinkHistoryPoint[];
  summary: InviteLinkHistorySummary;
};
export type AdCampaignInviteLinkHistory = {
  campaign: {
    id: string;
    title?: string | null;
  };
  inviteLinks: Array<
    Pick<
      TelegramInviteLink,
      "id" | "name" | "url" | "joinedCount" | "requestedCount" | "isRevoked"
    > & {
      summary: InviteLinkHistorySummary;
    }
  >;
  points: InviteLinkHistoryPoint[];
  summary: InviteLinkHistorySummary & {
    inviteLinksCount: number;
  };
};
