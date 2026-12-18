import type { TelegramInviteLinkAccountPreference } from "./telegram-capabilities";
import type { PaginatedResponse } from "../pagination";
import type { CrmConversationState } from "./telegram-crm-conversation-state";
import type { CrmManualSalesStatus } from "./telegram-crm-sales-workflow";
import type { TelegramAdSaleReturnType } from "./telegram-ad-sales";
import type { DisplayMoney } from "./display-money";
import type { ResolvedEmoji } from "./resolved-emoji";

export const CRM_FORWARD_PRESENTATION_VERSION = 3;

export type CrmForwardSource = {
  author?: string;
  username?: string;
  peerId?: string;
  postId?: number;
  date: string;
  avatarKey?: string;
  avatarPresentation?: ResolvedEmoji;
};

export const CRM_CONTACT_STAGES = [
  "NEW",
  "LEAD",
  "CUSTOMER",
  "LOST",
  "ANOTHER",
] as const;

export type CrmContactStage = (typeof CRM_CONTACT_STAGES)[number];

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
export { CRM_CONVERSATION_STATES } from "./telegram-crm-conversation-state";
export type { CrmConversationState } from "./telegram-crm-conversation-state";
export type CrmInitialImportStatus =
  | "NOT_STARTED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "FAILED";
export type CrmSyncStatus = "IDLE" | "SYNCING" | "RECOVERING" | "FAILED";

export const CRM_REPLY_STATUSES = [
  "NONE",
  "WAITING_FOR_CLIENT",
  "FIRST_INBOUND_READ",
  "FIRST_INBOUND_UNREAD",
  "CONVERSATION_UNANSWERED_READ",
  "CONVERSATION_UNANSWERED_UNREAD",
] as const;

export type CrmReplyStatus = (typeof CRM_REPLY_STATUSES)[number];

export type CrmReplySummary = {
  /** Whether an active Telegram conversation exists for the contact. */
  hasTelegramConversation?: boolean;
  status: CrmReplyStatus;
  inboundMessageCount: number;
  outboundMessageCount: number;
  countsComplete: boolean;
  unreadCount: number;
  muted: boolean;
};

export type CrmReplyAlertMuteInput = {
  muted: boolean;
};

export type CrmReplyAlertMuteResult = {
  replySummary: CrmReplySummary;
};

export const CRM_FOLLOW_UP_VIEWS = [
  "TODAY",
  "WAITING_FOR_REPLY",
  "WROTE_NO_REPLY",
  "READ_NO_REPLY",
] as const;
export type CrmFollowUpView = (typeof CRM_FOLLOW_UP_VIEWS)[number];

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

export type CrmWorkspaceSettings = {
  workspaceId: string;
  defaultCrmSenderAccountId: string | null;
  /** Telegram dialog-folder tags that define the visible CRM client cohort. */
  importTagIds: string[];
  purchaseTagId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type CrmPeerSummary = {
  id: string;
  telegramUserId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  photoUrl: string | null;
  avatarPresentation?: ResolvedEmoji | null;
};

export type CrmMessagePreview = {
  id: string;
  conversationId: string;
  direction: CrmMessageDirection;
  origin: CrmMessageOrigin;
  text: string | null;
  sentAt: string;
  readState: CrmReadState;
};

export type CrmTaskSummary = {
  id: string;
  title: string;
  dueAt: string;
  status: string;
  type: string;
  priority: string;
};

export type CrmActiveDealSummary = {
  id: string;
  title: string | null;
  status: string;
  placementCount: number;
  settlementCurrency: string;
  agreedAmount: string;
  paidAmount: string;
  paymentStatus: "UNPAID" | "PARTIALLY_PAID" | "PAID" | "OVERPAID";
  scheduledAt: string | null;
};

export type CrmTagSummary = {
  id: string;
  name: string;
  color: string | null;
  systemKey: string | null;
  isSystem: boolean;
  assignmentMode: "AUTOMATIC" | "MANUAL";
  /** Telegram Premium asset resolved for a synced dialog-folder tag. */
  emojiPresentation?: ResolvedEmoji | null;
};

export type CrmTagOption = CrmTagSummary & {
  contactCount: number;
};

export type CrmContactPaymentSummary = {
  currency: string;
  agreedAmount: string;
  paidAmount: string;
  outstandingAmount: string;
};

export type CrmContactChannelSummary = {
  instagram?: import('./crm-instagram-contacts').CrmInstagramMethod;
  id: string;
  type:
    | "TELEGRAM_USERNAME"
    | "TELEGRAM_USER_ID"
    | "INSTAGRAM"
    | "PHONE"
    | "EMAIL"
    | "WEBSITE"
    | "OTHER";
  value: string;
  label: string | null;
  isPrimary: boolean;
};

export type CrmContact = {
  id: string;
  workspaceId: string;
  displayName: string;
  companyName: string | null;
  telegramUsername: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  description: string | null;
  source: string | null;
  stage: CrmContactStage;
  manualSalesStatus?: CrmManualSalesStatus | null;
  salesStatusChangedAt?: string | null;
  ownerMemberId: string | null;
  avatarIconId?: string | null;
  avatarPresentation?: ResolvedEmoji | null;
  lastContactAt: string | null;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  lastPurchaseAt: string | null;
  nextContactAt: string | null;
  archivedAt: string | null;
  activeDealCount: number;
  createdAt: string;
  updatedAt: string;
};

export type CrmContactListItem = CrmContact & {
  hasScheduledTelegramMessages?: boolean;
  tags: CrmTagSummary[];
  isUnassignedClient: boolean;
  replySummary: CrmReplySummary;
  ownerMember: CrmMemberSummary | null;
  peer: CrmPeerSummary | null;
  contactChannels: CrmContactChannelSummary[];
  activeDeal: CrmActiveDealSummary | null;
  crossPromotions?: Array<{
    id: string;
    title: string;
    kind: string;
    status: string;
    scheduledAt: string;
    iconPresentation: ResolvedEmoji | null;
  }>;
  salesSummary: {
    totalSalesCount: number;
    paidSalesCount: number;
    completedSalesCount: number;
    totalPlacementsCount: number;
    revenueByCurrency: DisplayMoney[];
    purchasedChannels?: Array<{
      id: string;
      title: string;
      photoUrl: string | null;
    }>;
    purchaseAudience?: "BUSINESS" | "IMPROVEMENT" | "ALL" | null;
    purchaseAudienceIcon?: ResolvedEmoji | null;
    lastDealAt: string | null;
    lastDealReturnType?: TelegramAdSaleReturnType | null;
    dealMembers: CrmMemberSummary[];
  };
};

export type CrmContactDetail = CrmContact & {
  ownerMember: CrmMemberSummary | null;
  peers: CrmPeerSummary[];
  conversationAccounts: CrmAccountSummary[];
  unreadCount: number;
  tags: CrmTagSummary[];
  contactChannels: CrmContactChannelSummary[];
  paymentSummary: CrmContactPaymentSummary[];
  counts: {
    conversations: number;
    deals: number;
    openTasks: number;
    activities: number;
  };
};

export type CrmChatContactContext = Pick<
  CrmContact,
  "id" | "workspaceId" | "displayName" | "telegramUsername" | "ownerMemberId"
> & {
  peers: CrmPeerSummary[];
  conversationAccounts: CrmAccountSummary[];
};

export type CrmContactsListResult = PaginatedResponse<CrmContactListItem> & {
  availableTags: CrmTagOption[];
  counts: {
    tagged: number;
    untagged: number;
  };
};

export const CRM_CONTACT_SEGMENTS = ["ALL", "TAGGED", "UNTAGGED"] as const;
export type CrmContactSegment = (typeof CRM_CONTACT_SEGMENTS)[number];

/** A compact, portable record intended for deduplication and CRM research. */
export type CrmContactExport = {
  id: string;
  displayName: string;
  telegramUsername: string | null;
  tags: string[];
  /** Backward-compatible compact representation of deals. */
  purchases: Array<{
    title: string | null;
    status: string;
    currency: string;
    createdAt: string;
  }>;
  deals: Array<{
    id: string;
    title: string | null;
    status: string;
    stage: string;
    origin: string;
    currency: string;
    expectedCloseAt: string | null;
    createdAt: string;
  }>;
  crossPromotions: Array<{
    id: string;
    title: string;
    kind: string;
    status: string;
    scheduledAt: string;
    trackingEndsAt: string | null;
    createdAt: string;
  }>;
};

export type CrmAnalyticsPoint = {
  date: string;
  allClients: number;
  taggedClients: number;
  untaggedClients: number;
  buyers: number;
  conversionRate: number;
};

export type CrmAnalyticsSummary = {
  allClients: number;
  taggedClients: number;
  untaggedClients: number;
  buyers: number;
  conversionRate: number;
  averagePaidOrderValue: string;
  currency: string;
  displayAveragePaidOrderValue?: DisplayMoney;
  points: CrmAnalyticsPoint[];
};

export type CrmPeer = {
  id: string;
  workspaceId: string;
  telegramUserId: string;
  contactId: string | null;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  photoUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmConversation = {
  id: string;
  workspaceId: string;
  telegramCrmPeerId: string;
  contactId: string | null;
  mtprotoAccountId: string;
  telegramDialogId: string;
  state: CrmConversationState;
  historyCursorTelegramMessageId: number | null;
  historyExhausted: boolean;
  lastMessageAt: string | null;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  unreadCount: number;
  ignoreInUnread?: boolean;
  readState: CrmReadState;
  lastReadTelegramMessageId: string | null;
  lastReadInboxTelegramMessageId: number | null;
  lastReadOutboxTelegramMessageId: number | null;
  lastReadAt: string | null;
  incrementalSyncCheckpoint: string | null;
  recoveryCheckpoint: string | null;
  lastMeaningfulSyncAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmConversationListItem = CrmConversation & {
  account: CrmAccountSummary;
  peer: CrmPeerSummary;
};

export type CrmConversationsListResult =
  PaginatedResponse<CrmConversationListItem>;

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

export type CrmUnreadSummary = {
  total: number;
  contacts: number;
  inbox: number;
};

export type CrmAccountCapabilities = TelegramInviteLinkAccountPreference & {
  accountId: string;
  crmSyncEnabled: boolean;
  crmSendEnabled: boolean;
  mtprotoPublishingEnabled: boolean;
};

export type CrmAccountSyncState = {
  mtprotoAccountId: string;
  workspaceId: string;
  initialImportStatus: CrmInitialImportStatus;
  initialImportCursor: string | null;
  incrementalCheckpoint: string | null;
  recoveryCheckpoint: string | null;
  status: CrmSyncStatus;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastMeaningfulSyncAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type CrmSenderAccount = CrmAccountCapabilities & {
  label: string;
  status: "connected";
  isActive: true;
};
