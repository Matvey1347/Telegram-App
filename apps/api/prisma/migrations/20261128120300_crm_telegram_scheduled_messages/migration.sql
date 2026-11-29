ALTER TABLE "TelegramCrmConversation" ADD COLUMN "scheduledTelegramMessageIds" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "scheduledTelegramRevision" INTEGER NOT NULL DEFAULT 0;
