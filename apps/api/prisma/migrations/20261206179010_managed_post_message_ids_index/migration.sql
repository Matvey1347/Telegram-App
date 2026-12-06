-- Known alias closure is scoped by channel and matches exact published IDs.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TelegramManagedPost_message_ids_gin"
  ON "TelegramManagedPost" USING GIN ("telegramMessageIds");
