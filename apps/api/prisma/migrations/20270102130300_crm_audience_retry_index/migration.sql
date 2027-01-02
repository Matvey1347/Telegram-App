CREATE INDEX CONCURRENTLY "TelegramCrmMessage_audience_retry_idx"
  ON "TelegramCrmMessage" ("audienceRetryAt") WHERE "audiencePending" AND "audienceRetryAt" IS NOT NULL;
