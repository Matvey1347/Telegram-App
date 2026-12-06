CREATE TYPE "TelegramManualSyncScope" AS ENUM ('WORKSPACE', 'CHANNEL');
CREATE TYPE "TelegramManualSyncTargetStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED', 'CANCELLED');

CREATE TABLE "TelegramManualSyncOperation" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" UUID NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL,
  "scope" "TelegramManualSyncScope" NOT NULL,
  "requestedChannelId" TEXT,
  "requestedAccountId" TEXT,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelledAt" TIMESTAMP(3),
  CONSTRAINT "TelegramManualSyncOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramManualSyncOperation_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramManualSyncOperation_scope_check"
    CHECK (("scope" = 'CHANNEL' AND "requestedChannelId" IS NOT NULL) OR
      ("scope" = 'WORKSPACE' AND "requestedChannelId" IS NULL))
);
CREATE UNIQUE INDEX "TelegramManualSyncOperation_scope_command_key"
  ON "TelegramManualSyncOperation"("workspaceId","actorUserId","clientCommandId");
CREATE INDEX "TelegramManualSyncOperation_history_idx"
  ON "TelegramManualSyncOperation"("workspaceId","actorUserId","acceptedAt","id");

CREATE TABLE "TelegramManualSyncTarget" (
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "channelTitle" TEXT NOT NULL,
  "expectedChatId" TEXT,
  "expectedUsername" TEXT,
  "status" "TelegramManualSyncTargetStatus" NOT NULL DEFAULT 'PENDING',
  "dueAt" TIMESTAMP(3),
  "claimToken" UUID,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "result" JSONB,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramManualSyncTarget_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramManualSyncTarget_operationId_fkey"
    FOREIGN KEY ("operationId") REFERENCES "TelegramManualSyncOperation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramManualSyncTarget_active_check"
    CHECK (
      ("status" = 'PENDING' AND "dueAt" IS NOT NULL AND "claimToken" IS NULL)
      OR ("status" = 'RUNNING' AND "dueAt" IS NOT NULL AND "claimToken" IS NOT NULL)
      OR ("status" IN ('SUCCESS','PARTIAL','FAILED','CANCELLED') AND "dueAt" IS NULL AND "claimToken" IS NULL)
    ),
  CONSTRAINT "TelegramManualSyncTarget_attempts_check" CHECK ("attempts" >= 0)
);
CREATE UNIQUE INDEX "TelegramManualSyncTarget_operation_channel_key"
  ON "TelegramManualSyncTarget"("operationId","channelId");
CREATE INDEX "TelegramManualSyncTarget_due_idx" ON "TelegramManualSyncTarget"("dueAt","id");
CREATE INDEX "TelegramManualSyncTarget_operation_status_idx"
  ON "TelegramManualSyncTarget"("operationId","status","id");
