SET lock_timeout = '2s';
ALTER TABLE "TelegramCrmConversation" ADD COLUMN "leadsFolderProcessed" BOOLEAN;
RESET lock_timeout;
