ALTER TYPE "TelegramCrmManualSalesStatus" ADD VALUE 'VIP';
ALTER TYPE "TelegramCrmManualSalesStatus" ADD VALUE 'VP';

ALTER TABLE "TelegramCrmConversation"
  ADD COLUMN "manualSalesStatus" "TelegramCrmManualSalesStatus",
  ADD COLUMN "salesStatusChangedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "TelegramAdvertiserTag_id_workspaceId_key"
  ON "TelegramAdvertiserTag" ("id", "workspaceId");

CREATE TABLE "TelegramCrmConversationTagAssignment" (
  "conversationId" TEXT NOT NULL,
  "tagId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramCrmConversationTagAssignment_pkey" PRIMARY KEY ("conversationId", "tagId"),
  CONSTRAINT "CrmConversationTag_conversation_workspace_fkey"
    FOREIGN KEY ("conversationId", "workspaceId")
    REFERENCES "TelegramCrmConversation" ("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CrmConversationTag_tag_workspace_fkey"
    FOREIGN KEY ("tagId", "workspaceId")
    REFERENCES "TelegramAdvertiserTag" ("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CrmConversationTag_workspace_tag_idx"
  ON "TelegramCrmConversationTagAssignment" ("workspaceId", "tagId");
