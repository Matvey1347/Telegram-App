export const OPERATIONAL_HISTORY_RETENTION_CONFIG = {
  telegramBotDays: 30,
  scheduledTaskRunDays: 90,
  // System Bot link tokens hold Telegram IDs/username; keep 1 day of diagnostics after expiry.
  systemBotLinkTokenGraceHours: 24,
  systemBotLinkTokenBatch: 500,
} as const;
