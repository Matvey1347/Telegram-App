ALTER TABLE "TelegramAiPostingTestRun"
  ADD COLUMN "commandActorId" TEXT,
  ADD COLUMN "clientCommandId" TEXT,
  ADD COLUMN "historyHiddenAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "TelegramAiPostingTestRun_command_key"
  ON "TelegramAiPostingTestRun" ("workspaceId", "telegramChannelId", "commandActorId", "clientCommandId");
