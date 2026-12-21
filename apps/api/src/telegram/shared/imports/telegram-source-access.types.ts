import type {
  TelegramChannelDataType,
  TelegramChannelSourceRole,
  TelegramDataSourceStatus,
  TelegramSourceType,
} from '@prisma/client';

export type TelegramSourcePermissions = {
  canPostMessages: boolean;
  canEditMessages: boolean;
  canDeleteMessages: boolean;
  canInviteUsers: boolean;
  canManageInviteLinks: boolean;
  canViewStats: boolean;
};

export type AccessInput = {
  workspaceId: string;
  channelId: string;
  sourceId: string;
  sourceType: TelegramSourceType;
  role: TelegramChannelSourceRole;
  permissions: TelegramSourcePermissions;
  rawPermissions?: unknown;
};

export type AttributionInput = {
  workspaceId: string;
  channelId: string;
  sourceId: string;
  sourceType: TelegramSourceType;
  dataType: TelegramChannelDataType;
  status?: TelegramDataSourceStatus;
  sourceDisplayName?: string | null;
  errorMessage?: string | null;
  metadata?: unknown;
};

export const dataTypeLabels: Record<TelegramChannelDataType, string> = {
  CHANNEL_INFO: 'Channel info',
  POSTS: 'Posts',
  INVITE_LINKS: 'Invite links',
  STATS: 'Stats',
  MEMBERS: 'Members',
  REACTIONS: 'Reactions',
  VIEWS: 'Views',
  OTHER: 'Other',
};
export const TELEGRAM_BROADCAST_STATS_MIN_SUBSCRIBERS = 50;
export const BOT_API_CAPTION_LIMIT = 1024;
export const BOT_API_MESSAGE_LIMIT = 4096;
// Older Premium records could store a guessed limit even with "telegram_config".
export function mtprotoPublishingCaptionLimit(account?: {
  captionLengthMax: number;
  isPremium: boolean;
  premiumCheckedAt: Date | null;
  premiumCapabilities: unknown;
} | null) {
  const limits = account?.premiumCapabilities as { limitsSource?: unknown } | null;
  return account?.premiumCheckedAt &&
    limits?.limitsSource === (account.isPremium ? 'telegram_app_config' : 'telegram_config')
    ? account.captionLengthMax
    : BOT_API_CAPTION_LIMIT;
}

export const TELEGRAM_SYSTEM_BOT_SOURCE_ID = 'system-bot';
export const TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID = 'system-bot-production';

export function isBuiltInSystemBotSource(sourceId: string) {
  return (
    sourceId === TELEGRAM_SYSTEM_BOT_SOURCE_ID ||
    sourceId === TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID
  );
}

export function builtInSystemBotDisplayName(sourceId: string) {
  return sourceId === TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID
    ? 'Production system bot'
    : 'System bot';
}
