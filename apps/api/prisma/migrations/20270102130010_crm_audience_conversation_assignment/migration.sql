SET lock_timeout = '500ms';
ALTER TABLE "TelegramCrmConversationTagAssignment" ADD COLUMN "audienceSource" VARCHAR(32), ADD COLUMN "audiencePriceAt" TIMESTAMP(3), ADD COLUMN "audiencePriceMessageId" TEXT, ADD COLUMN "audiencePriceEditedAt" TIMESTAMP(3), ADD COLUMN "audiencePriceTextHash" VARCHAR(64);
