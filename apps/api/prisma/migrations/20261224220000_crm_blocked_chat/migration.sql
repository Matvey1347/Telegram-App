-- A chat removed from the CRM for good: sync skips this Telegram user for this account.
CREATE TABLE "TelegramCrmBlockedChat" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "mtprotoAccountId" TEXT NOT NULL,
    "telegramUserId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "username" TEXT,
    "conversationId" TEXT NOT NULL,
    "ownerMemberId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "allowedAt" TIMESTAMP(3),

    CONSTRAINT "TelegramCrmBlockedChat_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TelegramCrmBlockedChat_mtprotoAccountId_telegramUserId_key" ON "TelegramCrmBlockedChat"("mtprotoAccountId", "telegramUserId");
CREATE INDEX "TelegramCrmBlockedChat_workspaceId_createdAt_id_idx" ON "TelegramCrmBlockedChat"("workspaceId", "createdAt", "id");
CREATE INDEX "TelegramCrmBlockedChat_workspaceId_conversationId_idx" ON "TelegramCrmBlockedChat"("workspaceId", "conversationId");

ALTER TABLE "TelegramCrmBlockedChat" ADD CONSTRAINT "TelegramCrmBlockedChat_account_workspace_fkey" FOREIGN KEY ("mtprotoAccountId", "workspaceId") REFERENCES "TelegramUserAccountIntegration"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- A chat allowed again never takes back messages sent before that moment.
ALTER TABLE "TelegramCrmConversation" ADD COLUMN "messagesHiddenBefore" TIMESTAMP(3);
