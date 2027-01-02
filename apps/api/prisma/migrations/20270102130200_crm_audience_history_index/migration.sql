CREATE INDEX CONCURRENTLY "TelegramCrmMessage_audience_history_idx"
  ON "TelegramCrmMessage" ("workspaceId", "sentAt" DESC, "id" DESC)
  WHERE "direction" = 'OUTBOUND' AND "deletedAt" IS NULL AND NOT "hiddenByHistoryDeletion" AND "text" IS NOT NULL;
