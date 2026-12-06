CREATE TYPE "TelegramDraftImportOperationStatus" AS ENUM (
  'PENDING', 'RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED', 'CANCELLED'
);

CREATE TABLE "TelegramDraftImportOperation" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" TEXT NOT NULL,
  "manifestHash" VARCHAR(64) NOT NULL,
  "manifest" JSONB NOT NULL,
  "status" "TelegramDraftImportOperationStatus" NOT NULL DEFAULT 'PENDING',
  "total" INTEGER NOT NULL,
  "cursor" INTEGER NOT NULL DEFAULT 0,
  "items" JSONB NOT NULL DEFAULT '[]',
  "claimToken" TEXT,
  "dueAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramDraftImportOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramDraftImportOperation_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramDraftImportOperation_channelId_fkey"
    FOREIGN KEY ("channelId") REFERENCES "TelegramChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramDraftImportOperation_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TelegramDraftImportOperation_scope_command_key"
  ON "TelegramDraftImportOperation"("workspaceId", "channelId", "actorUserId", "clientCommandId");
CREATE INDEX "TelegramDraftImportOperation_scope_history_idx"
  ON "TelegramDraftImportOperation"("workspaceId", "channelId", "actorUserId", "createdAt");
CREATE INDEX "TelegramDraftImportOperation_scope_updated_idx"
  ON "TelegramDraftImportOperation"("workspaceId", "channelId", "actorUserId", "updatedAt", "id");
CREATE INDEX "TelegramDraftImportOperation_due_idx"
  ON "TelegramDraftImportOperation"("status", "dueAt", "id");
CREATE INDEX "TelegramDraftImportOperation_channelId_idx" ON "TelegramDraftImportOperation"("channelId");
CREATE INDEX "TelegramDraftImportOperation_actorUserId_idx" ON "TelegramDraftImportOperation"("actorUserId");
