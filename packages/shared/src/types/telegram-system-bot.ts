import type { ResolvedEmoji } from "./resolved-emoji";
import type { TelegramPostButtonRows } from "./telegram-post-buttons";
import type { TelegramPostMediaItem } from "./telegram-post-media";

export const TELEGRAM_SYSTEM_BOT_IMPORT_ACTIVE_ERROR_CODE =
  "TELEGRAM_SYSTEM_BOT_IMPORT_ACTIVE";

/** This server can send as the bot but gets none of its messages, so a post sent to the bot would never arrive. */
export const TELEGRAM_SYSTEM_BOT_NOT_LISTENING_ERROR_CODE =
  "TELEGRAM_SYSTEM_BOT_NOT_LISTENING";

export const TELEGRAM_SYSTEM_BOT_POST_IMPORT_MAX_POSTS = 50;

export type TelegramSystemBotPostImportMode = "single" | "multiple";

export type TelegramSystemBotPostImportStatus =
  | "ACTIVE"
  | "COMPLETED"
  | "CANCELLED"
  | "EXPIRED"
  | "FAILED";

export type TelegramSystemBotPostDraft = {
  title: string;
  text: string;
  /** Exact visible text from Telegram, without URLs or markup delimiters. */
  plainText?: string;
  /** Exact sanitized Telegram entity rendering retained during import. */
  formattedHtml?: string;
  imageUrls: string[];
  mediaItems?: TelegramPostMediaItem[];
  buttonRows: TelegramPostButtonRows;
};

/** What every promo of one batch shares; each forwarded post becomes its own promo, named after its first line. */
export type PromoBatchSettings = {
  /** Only for posts without words; they are numbered. */
  title?: string;
  telegramChannelId?: string | null;
  advertiserId?: string | null;
  assignedMemberId?: string | null;
  iconId?: string | null;
  isClient?: boolean;
  isLeads?: boolean;
  leadTypes?: string[];
};

export type PrepareTelegramSystemBotPostImportPayload = {
  mode: TelegramSystemBotPostImportMode;
  context?: string;
  replaceActive?: boolean;
  /** `multiple` only: Finish in the bot saves one promo per post; the drafts come back titled as the promos. */
  promoBatch?: PromoBatchSettings;
};

export type TelegramSystemBotPostImportStart = {
  workflowId: string;
  mode: TelegramSystemBotPostImportMode;
};

export type TelegramSystemBotPostImportResult =
  | {
      ready: false;
      mode: TelegramSystemBotPostImportMode;
      status: Exclude<TelegramSystemBotPostImportStatus, "COMPLETED">;
    }
  | {
      ready: true;
      mode: TelegramSystemBotPostImportMode;
      status: "COMPLETED";
      drafts: TelegramSystemBotPostDraft[];
    };

export type CancelTelegramSystemBotPostImportResult = {
  workflowId: string;
  mode: TelegramSystemBotPostImportMode;
  status: "CANCELLED";
};

export type TelegramSystemBotConnectionStatus = {
  connected: boolean;
  username: string | null;
  firstName: string | null;
  connectedAt: string | null;
  currentWorkspaceId: string | null;
  currentWorkspaceName: string | null;
  botUsername: string | null;
  /** Null when the API process is intentionally not running a System Bot runtime. */
  runtimeEnvironment?: "LOCAL" | "PRODUCTION" | null;
};

export type TelegramSystemBotNotificationGroupStatus = {
  connected: boolean;
  photoUrl?: string | null;
  linkPending?: boolean;
  chatTitle: string | null;
  botUsername: string | null;
  runtimeEnvironment?: "LOCAL" | "PRODUCTION" | null;
  botRuntimes?: TelegramSystemBotRuntimeInfo[];
};

export type TelegramSystemBotRuntimeInfo = {
  environment: "LOCAL" | "PRODUCTION";
  username: string | null;
  selected: boolean;
};

export type TelegramSystemBotNotificationGroupLink = {
  token: string;
  botUsername: string;
  expiresAt: string;
  botRuntimes?: TelegramSystemBotRuntimeInfo[];
};

export type TelegramSystemBotNotificationAccountStatus = {
  connected: boolean;
  photoUrl?: string | null;
  linkPending?: boolean;
  telegramUserId?: string | null;
  telegramUsername: string | null;
  displayName: string | null;
  botUsername: string | null;
  runtimeEnvironment?: "LOCAL" | "PRODUCTION" | null;
  botRuntimes?: TelegramSystemBotRuntimeInfo[];
};

export type TelegramSystemBotNotificationAccountLink = {
  token: string;
  botUsername: string;
  expiresAt: string;
  runtimeEnvironment?: "LOCAL" | "PRODUCTION" | null;
  botRuntimes?: TelegramSystemBotRuntimeInfo[];
};

export type TelegramChannelSystemBotConnectionStatus =
  | "CONNECTED"
  | "NOT_CONNECTED"
  | "MISSING_POST_PERMISSION"
  | "UNVERIFIED"
  | "NOT_CONFIGURED";

/** Last known publishing access for the workspace System Bot in one channel. */
export type TelegramChannelSystemBotConnection = {
  connected: boolean;
  status: TelegramChannelSystemBotConnectionStatus;
  botUsername: string | null;
  lastCheckedAt: string | null;
  requiredPermission: "POST_MESSAGES";
};

export type TelegramSystemBotLinkPreview = {
  expiresAt: string;
  telegramUsername: string | null;
  telegramFirstName: string | null;
};

export type TelegramSystemBotWorkspace = {
  id: string;
  name: string;
  role: "owner" | "admin" | "MEDIA_BUYER" | "member";
  selected: boolean;
  avatarPresentation?: ResolvedEmoji | null;
};

export type UpdateTelegramSystemBotSubscriptionPayload = {
  workspaceId: string;
  taskKey: string;
  enabled: boolean;
  notifyOnSuccess: boolean;
  notifyOnFailure: boolean;
};

export type UpdateTelegramSystemBotGroupSubscriptionsPayload = {
  workspaceId: string;
  groupKey: "TELEGRAM";
  notifyOnSuccess: boolean;
  notifyOnFailure: boolean;
};

export type TelegramSystemBotTaskSubscriptionView =
  UpdateTelegramSystemBotSubscriptionPayload;

export type TelegramSystemBotTaskSubscriptionsResponse = {
  connected: boolean;
  botUsername: string | null;
  workspaceId: string;
  items: TelegramSystemBotTaskSubscriptionView[];
};
