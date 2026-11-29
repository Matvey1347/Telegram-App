ALTER TABLE "TelegramCrmConversation" ADD COLUMN "historyDeletedThroughMessageId" INTEGER;
ALTER TABLE "TelegramCrmMessage" ADD COLUMN "hiddenByHistoryDeletion" BOOLEAN NOT NULL DEFAULT false;
