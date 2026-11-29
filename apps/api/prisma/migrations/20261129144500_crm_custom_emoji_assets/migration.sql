CREATE TABLE "TelegramCrmEmojiAsset" (
  "workspaceId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "payload" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramCrmEmojiAsset_pkey" PRIMARY KEY ("workspaceId", "documentId"),
  CONSTRAINT "TelegramCrmEmojiAsset_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TelegramCrmEmojiAsset_workspace_created_idx" ON "TelegramCrmEmojiAsset"("workspaceId", "createdAt", "documentId");

ALTER TABLE "TelegramCrmAccountSyncState"
  ADD COLUMN "emojiBackfillCreatedAt" TIMESTAMP(3),
  ADD COLUMN "emojiBackfillMessageId" TEXT;

CREATE INDEX "TelegramCrmMessage_crm_emoji_backfill_idx" ON "TelegramCrmMessage"("workspaceId", "mtprotoAccountId", "createdAt", "id")
  WHERE "deletedAt" IS NULL AND (
    "contentMetadata" @? '$.entities[*] ? (@.type == "customEmoji")'
    OR "contentMetadata" @? '$.reactions[*].emoji ? (@ starts with "custom:")'
    OR "contentMetadata" @? '$.inlineLinks[*][*].iconCustomEmojiId'
  );
