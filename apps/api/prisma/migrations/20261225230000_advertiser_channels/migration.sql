BEGIN;
SET LOCAL lock_timeout = '5s';

-- The channels a client advertises; a channel keeps any number of links.
CREATE TABLE "TelegramAdvertiserChannel" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "advertiserId" TEXT NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "photoUrl" TEXT,
    "telegramChatId" TEXT,
    "telegramChannelId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramAdvertiserChannel_pkey" PRIMARY KEY ("id")
);

-- The table is new and empty, so its indexes and keys lock nothing in use.
CREATE INDEX "TelegramAdvertiserChannel_advertiserId_workspaceId_idx" ON "TelegramAdvertiserChannel"("advertiserId", "workspaceId");
CREATE INDEX "TelegramAdvertiserChannel_telegramChannelId_idx" ON "TelegramAdvertiserChannel"("telegramChannelId");
-- Telegram names the chat only where our account is a member: many rows have none.
CREATE UNIQUE INDEX "TelegramAdvertiserChannel_workspaceId_advertiserId_telegram_key" ON "TelegramAdvertiserChannel"("workspaceId", "advertiserId", "telegramChatId");
ALTER TABLE "TelegramAdvertiserChannel" ADD CONSTRAINT "TelegramAdvertiserChannel_advertiserId_workspaceId_fkey" FOREIGN KEY ("advertiserId", "workspaceId") REFERENCES "TelegramAdvertiser"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TelegramAdvertiserChannel" ADD CONSTRAINT "TelegramAdvertiserChannel_telegramChannelId_fkey" FOREIGN KEY ("telegramChannelId") REFERENCES "TelegramChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TelegramAdvertiserLink" ADD COLUMN "advertiserChannelId" TEXT, ADD COLUMN "name" VARCHAR(160);
-- NOT VALID here; the next migration validates it outside this transaction.
ALTER TABLE "TelegramAdvertiserLink" ADD CONSTRAINT "TelegramAdvertiserLink_advertiserChannelId_fkey" FOREIGN KEY ("advertiserChannelId") REFERENCES "TelegramAdvertiserChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

COMMIT;
