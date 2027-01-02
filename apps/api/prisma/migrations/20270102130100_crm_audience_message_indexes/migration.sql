CREATE INDEX CONCURRENTLY "TelegramCrmMessage_audience_pending_idx"
  ON "TelegramCrmMessage" ("createdAt", "id") WHERE "audiencePending";
