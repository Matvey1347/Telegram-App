import type { TelegramPostButtonRows } from "./telegram-post-buttons";
import type { TelegramPostMediaItem } from "./telegram-post-media";
import type { ResolvedEmoji } from "./resolved-emoji";
import type { PaginatedResponse } from "../pagination";

export type MutualPromotionFolderStatus =
  | "DRAFT"
  | "SCHEDULED"
  | "ACTIVE"
  | "DELETING"
  | "COMPLETED"
  | "CANCELLED";

/** The three operational inboxes used by the folders screen. */
export type MutualPromotionFolderListStatus =
  | "ACTIVE"
  | "SCHEDULED"
  | "COMPLETED";

export type MutualPromotionParticipantRole = "PUBLISHER" | "PAID";

export type MutualPromotionInviteLinkMode = "FOLDER_ONLY" | "REUSABLE";

export type MutualPromotionDeliveryStatus =
  | "PENDING"
  | "PUBLISHING"
  | "PUBLISHED"
  | "DELETING"
  | "DELETED"
  | "FAILED"
  | "SKIPPED";

export type MutualPromotionFolderParticipantInput = {
  telegramChannelId: string;
  role: MutualPromotionParticipantRole;
  inviteLinkId: string;
  expense?: {
    accountId: string;
    amount: number;
  } | null;
};

export type MutualPromotionExpenseAllocation = {
  mode: "EQUAL";
  accountId: string;
  totalAmount: number;
};

export type CreateMutualPromotionFolderPayload = {
  title: string;
  titleTemplate?: string | null;
  startsAt: string;
  endsAt: string;
  notes?: string | null;
  assignedMemberId?: string | null;
  participants: MutualPromotionFolderParticipantInput[];
  expenseAllocation?: MutualPromotionExpenseAllocation | null;
};

export type UpdateMutualPromotionFolderPayload =
  CreateMutualPromotionFolderPayload;

export type UpdateMutualPromotionFolderTitlePayload = {
  title: string;
  titleTemplate?: string | null;
};

export type UpdateMutualPromotionInviteLinksPayload = {
  participants: Array<{
    participantId: string;
    inviteLinkId: string;
  }>;
};

export type CreateMutualPromotionPostPayload = {
  importWorkflowId: string;
  posts: Array<{
    scheduledAt: string;
    title: string;
    text: string;
    imageUrls: string[];
    mediaItems?: TelegramPostMediaItem[];
    buttonRows: TelegramPostButtonRows;
  }>;
};

export type UpdateMutualPromotionPostPayload = {
  scheduledAt: string;
  title: string;
  text: string;
  imageUrls: string[];
  mediaItems?: TelegramPostMediaItem[];
  buttonRows: TelegramPostButtonRows;
};

export type MutualPromotionExpensePayload = {
  accountId: string;
  amount: number;
};

export type MutualPromotionInviteLinkOption = {
  id: string;
  telegramChannelId: string;
  name: string;
  url: string;
  joinedCount: number;
  requestedCount: number;
  isRevoked: boolean;
  isDefaultForChannel?: boolean;
  isDefaultForFolders?: boolean;
  isDefaultForMutualPromotion?: boolean;
  available: boolean;
  unavailableReason: "ADS" | "OVERLAP" | null;
  creatorUsername: string | null;
  creatorFirstName: string | null;
  creatorPhotoUrl: string | null;
  creatorMember: {
    id: string;
    name: string;
    avatarPresentation: ResolvedEmoji | null;
  } | null;
};

export type ImportMutualPromotionInviteLinkPayload = {
  telegramChannelId: string;
  url: string;
  folderId?: string;
  startsAt?: string;
  endsAt?: string;
};

export type MutualPromotionFolderListItem = {
  id: string;
  title: string;
  titleTemplate: string | null;
  status: MutualPromotionFolderStatus;
  startsAt: string;
  endsAt: string;
  closedAt?: string;
  notes: string | null;
  participantCount: number;
  publisherCount: number;
  paidCount: number;
  postCount: number;
  channels: Array<{
    id: string;
    title: string;
    username: string | null;
    photoUrl: string | null;
    role: MutualPromotionParticipantRole;
    stats: MutualPromotionFolderParticipantStats;
    kpi: {
      currency: string;
      targetFrom: number | null;
      targetTo: number | null;
      acceptableFrom: number | null;
      acceptableTo: number | null;
      stopFrom: number | null;
      stopTo: number | null;
    };
  }>;
  createdAt: string;
  updatedAt: string;
};

export type MutualPromotionFolderListResponse =
  PaginatedResponse<MutualPromotionFolderListItem> & {
    statusCounts: Record<MutualPromotionFolderListStatus, number>;
  };

export type MutualPromotionFolderExpense = {
  transactionId: string;
  accountId: string;
  accountName: string;
  amount: number;
  currency: string;
  amountInPrimaryCurrency: number;
};

export type MutualPromotionFolderParticipantStats = {
  inviteLinkTotalCount: number | null;
  currentJoinedCount?: number | null;
  currentRequestedCount?: number | null;
  peakRequestedCount?: number | null;
  joinedCount: number | null;
  requestedCount: number | null;
  acquiredCount: number | null;
  unsubscribedCount: number | null;
  unsubscribedIsEstimate: boolean;
  audienceDelta: number | null;
  retainedCount: number | null;
  subscriberPrice: number | null;
  retainedSubscriberPrice: number | null;
  currency: string | null;
  dataQuality:
    | "PENDING"
    | "CURRENT_COUNTERS"
    | "CACHED_BOUNDARIES"
    | "INCOMPLETE";
};

export type MutualPromotionAttributionHistory = {
  startsAt: string;
  endsAt: string;
  endsAtSource: "FINAL_CAPTURE" | "NEXT_FOLDER" | "CURRENT_TIME";
  points: Array<{
    at: string;
    joinedCount: number | null;
    requestedCount: number | null;
    acquiredCount: number | null;
    unsubscribedCount: number | null;
    audienceDelta: number | null;
  }>;
};

export type MutualPromotionFolderParticipant = {
  id: string;
  telegramChannelId: string;
  role: MutualPromotionParticipantRole;
  inviteLinkMode: MutualPromotionInviteLinkMode;
  channel: {
    id: string;
    title: string;
    username: string | null;
    photoUrl: string | null;
  };
  inviteLink: {
    id: string;
    name: string;
    url: string;
    joinedCount: number;
    requestedCount: number;
    creatorUsername: string | null;
    creatorFirstName: string | null;
    creatorPhotoUrl: string | null;
    creatorMember: {
      id: string;
      name: string;
      avatarPresentation: ResolvedEmoji | null;
    } | null;
  };
  subscribersAtStart: number | null;
  subscribersAtEnd: number | null;
  inviteJoinedAtStart: number | null;
  inviteJoinedAtEnd: number | null;
  inviteRequestedAtStart: number | null;
  inviteRequestedAtEnd: number | null;
  baselineCapturedAt: string | null;
  finalCapturedAt: string | null;
  expense: MutualPromotionFolderExpense | null;
  stats: MutualPromotionFolderParticipantStats;
  attributionHistory: MutualPromotionAttributionHistory;
};

export type MutualPromotionPostDelivery = {
  id: string;
  participantId: string;
  telegramChannelId: string;
  managedPostId: string | null;
  status: MutualPromotionDeliveryStatus;
  publishedAt: string | null;
  deletedAt: string | null;
  lastError: string | null;
};

export type MutualPromotionFolderPost = {
  id: string;
  title: string;
  text: string | null;
  imageUrls: string[];
  mediaItems?: TelegramPostMediaItem[];
  buttonRows: TelegramPostButtonRows;
  scheduledAt: string;
  position: number;
  deliveries: MutualPromotionPostDelivery[];
  createdAt: string;
  updatedAt: string;
};

export type MutualPromotionFolderDetail = MutualPromotionFolderListItem & {
  assignedMemberId: string | null;
  participants: MutualPromotionFolderParticipant[];
  posts: MutualPromotionFolderPost[];
};

export type MutualPromotionActivationResult = {
  folder: MutualPromotionFolderDetail;
  deliveriesCreated: number;
  successCount: number;
  failedCount: number;
  telegramNativeCount: number;
  localSchedulerCount: number;
};

export type MutualPromotionActivationReceipt = {
  id: string;
  folderId: string;
  acceptedAt: string;
};

export type MutualPromotionActivationOperation = MutualPromotionActivationReceipt & {
  folderTitle: string;
  status: Exclude<MutualPromotionFolderStatus, "DRAFT"> | "DELETED";
  total: number;
  scheduled: number;
  published: number;
  pending: number;
  verificationPending: number;
  failed: number;
  deleted: number;
  skipped: number;
};

export type MutualPromotionActivationProgress = {
  deliveryId: string | null;
  folderPostId: string | null;
  postTitle: string | null;
  telegramChannelId: string | null;
  channelTitle: string | null;
  mode: "TELEGRAM_NATIVE" | "LOCAL_SCHEDULER" | null;
  status: "PREPARING" | "SCHEDULING" | "SCHEDULED" | "FAILED";
  success: boolean | null;
  message: string;
  error?: string;
};

export type MutualPromotionActivationProgressHandler = (
  item: MutualPromotionActivationProgress,
  current: number,
  total: number,
) => void;
