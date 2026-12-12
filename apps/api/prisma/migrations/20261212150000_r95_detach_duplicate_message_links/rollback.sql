-- Manual rollback for 20261212150000_r95_detach_duplicate_message_links.
-- Run once, in a transaction, only on request; then DROP SCHEMA r95_backup CASCADE.
UPDATE "TelegramManagedPost" p SET
  "text" = b."text", "scheduledAt" = b."scheduledAt", "deleteAt" = b."deleteAt",
  "deleteAfterHours" = b."deleteAfterHours",
  "telegramMessageIds" = b."telegramMessageIds",
  "telegramMessageUrls" = b."telegramMessageUrls",
  "telegramScheduledMessageIds" = b."telegramScheduledMessageIds",
  "telegramIdVerificationStatus" = b."telegramIdVerificationStatus"::"TelegramManagedPostIdVerificationStatus",
  "publicationSlotId" = b."publicationSlotId", "plannerSlotId" = b."plannerSlotId",
  "telegramPostId" = b."telegramPostId", "lastTelegramSyncNote" = b."lastTelegramSyncNote"
FROM r95_backup.post_link b WHERE b."postId" = p.id;
