SET LOCAL lock_timeout = '2s';

ALTER TABLE "TelegramInviteLink"
  ADD COLUMN "joinedReadStartedAt" TIMESTAMP(3),
  ADD COLUMN "requestedReadStartedAt" TIMESTAMP(3),
  ADD COLUMN "botEventsInitializedAt" TIMESTAMP(3);

CREATE TABLE "TelegramBotInviteEvent" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "updateId" BIGINT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "telegramUserId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramBotInviteEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TelegramBotInviteEvent_botId_updateId_channelId_key" ON "TelegramBotInviteEvent"("botId", "updateId", "channelId");
CREATE INDEX "TelegramBotInviteEvent_channelId_url_occurredAt_idx" ON "TelegramBotInviteEvent"("channelId", "url", "occurredAt");
CREATE INDEX "TelegramBotInviteEvent_channelId_url_user_kind_date_idx" ON "TelegramBotInviteEvent"("channelId", "url", "telegramUserId", "kind", "occurredAt");
CREATE INDEX "TelegramBotInviteEvent_occurredAt_idx" ON "TelegramBotInviteEvent"("occurredAt");
