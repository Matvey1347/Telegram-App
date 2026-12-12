-- Manual rollback for 20261212150000_r95_detach_duplicate_message_links.
-- Run once, in a transaction, only on request; then drop the backup table.
UPDATE "TelegramManagedPost" p SET
  "status" = b."status", "text" = b."text", "scheduledAt" = b."scheduledAt",
  "deleteAt" = b."deleteAt", "deleteAfterHours" = b."deleteAfterHours",
  "telegramMessageIds" = b."telegramMessageIds",
  "telegramMessageUrls" = b."telegramMessageUrls",
  "telegramScheduledMessageIds" = b."telegramScheduledMessageIds",
  "telegramIdVerificationStatus" = b."telegramIdVerificationStatus",
  "telegramRemoteStatus" = b."telegramRemoteStatus"
FROM "R95PostLinkBackup" b WHERE b."postId" = p.id;
-- DROP TABLE "R95PostLinkBackup";
