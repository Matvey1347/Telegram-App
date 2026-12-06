-- Nonunique additive index; historical ownership duplicates require audit.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TelegramAdSalePlacement_raw_post_idx"
  ON "TelegramAdSalePlacement"("workspaceId", "telegramPostId");
