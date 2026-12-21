export const TELEGRAM_CHANNEL_SOURCE_KEYS = [
  "syncIncludePublicInfo",
  "syncIncludeInviteLinks",
  "syncIncludeHistoricalPosts",
  "syncIncludePostMetrics",
  "syncIncludeOlderPosts",
  "syncIncludeChannelStats",
  "syncIncludeManagedPosts",
  "syncIncludeAudienceSnapshot",
] as const;

export type TelegramChannelSourceKey =
  (typeof TELEGRAM_CHANNEL_SOURCE_KEYS)[number];
export type TelegramChannelSourceHealth = {
  enabled: boolean | null;
  status: "ok" | "stale" | "disabled" | "error" | "unknown";
  lastSuccessAt: string | null;
  ageDays: number | null;
  isStale: boolean;
  autoSyncEnabled: boolean;
  errorCode: string | null;
};
export type TelegramChannelSourcesHealth = Record<
  TelegramChannelSourceKey,
  TelegramChannelSourceHealth
>;
