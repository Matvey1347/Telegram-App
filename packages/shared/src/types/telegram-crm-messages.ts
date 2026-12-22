import type { ResolvedEmoji } from "./resolved-emoji";

export const CRM_MESSAGE_DIRECTIONS = ["INBOUND", "OUTBOUND"] as const;
export type CrmMessageDirection = (typeof CRM_MESSAGE_DIRECTIONS)[number];

export const CRM_MESSAGE_ORIGINS = [
  "MANUAL",
  "SYSTEM",
  "TELEGRAM_SYNC",
] as const;
export type CrmMessageOrigin = (typeof CRM_MESSAGE_ORIGINS)[number];

export type CrmReadState = "UNKNOWN" | "UNREAD" | "READ";
export type CrmDeliveryState =
  | "UNKNOWN"
  | "PENDING"
  | "SENT"
  | "DELIVERED"
  | "FAILED";
export type CrmMemberSummary = {
  id: string;
  name: string;
  email: string | null;
  avatarPresentation: ResolvedEmoji | null;
};

export type CrmAccountSummary = {
  id: string;
  label: string;
  username: string | null;
  photoUrl: string | null;
};

export type CrmMessage = {
  id: string;
  workspaceId: string;
  conversationId: string;
  telegramMessageId: string;
  telegramMessageIdNumeric: number | null;
  clientIdempotencyKey: string | null;
  mtprotoAccountId: string;
  direction: CrmMessageDirection;
  origin: CrmMessageOrigin;
  sentByMemberId: string | null;
  text: string | null;
  contentMetadata: Record<string, unknown> | null;
  sentAt: string;
  editedAt: string | null;
  deletedAt?: string | null;
  readState: CrmReadState;
  deliveryState: CrmDeliveryState;
  createdAt: string;
};

export type CrmMessageWithAttribution = CrmMessage & {
  sentByMember: CrmMemberSummary | null;
};

export type CrmMessageListItem = CrmMessageWithAttribution & {
  /** Optional legacy attribution; compact chat pages intentionally omit joins. */
  account?: CrmAccountSummary;
  sentByMember: CrmMemberSummary | null;
};

export type CrmMessagesCursorPage = {
  items: CrmMessageListItem[];
  nextCursor: string | null;
  hasMore: boolean;
};
