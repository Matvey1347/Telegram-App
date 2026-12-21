BEGIN;

ALTER TABLE "TelegramManagedPostLegacyWithdrawal"
    ADD COLUMN "managedPostId" TEXT,
    ADD COLUMN "channelId" TEXT;

UPDATE "TelegramManagedPostLegacyWithdrawal" AS withdrawal
SET "managedPostId" = post."id",
    "channelId" = post."telegramChannelId"
FROM "TelegramManagedPost" AS post
WHERE post."id" = withdrawal."postId";

ALTER TABLE "TelegramManagedPostLegacyWithdrawal"
    ALTER COLUMN "channelId" SET NOT NULL,
    DROP CONSTRAINT "TelegramManagedPostLegacyWithdrawal_postId_fkey",
    ADD CONSTRAINT "TelegramManagedPostLegacyWithdrawal_managedPostId_fkey"
      FOREIGN KEY ("managedPostId") REFERENCES "TelegramManagedPost"("id")
      ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "TelegramManagedPostLegacyWithdrawal_channelId_fkey"
      FOREIGN KEY ("channelId") REFERENCES "TelegramChannel"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "TelegramManagedPostLegacyWithdrawal_managedPostId_key"
    ON "TelegramManagedPostLegacyWithdrawal"("managedPostId");
CREATE INDEX "TelegramManagedPostLegacyWithdrawal_channelId_idx"
    ON "TelegramManagedPostLegacyWithdrawal"("channelId");

COMMIT;
