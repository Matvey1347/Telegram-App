CREATE TYPE "TelegramRescheduleBatchStatus" AS ENUM ('PENDING','RUNNING','SUCCESS','PARTIAL','FAILED','CANCELLED');
CREATE TYPE "TelegramRescheduleItemStatus" AS ENUM ('PENDING','RUNNING','SUCCESS','FAILED','UNKNOWN','CANCELLED');
CREATE TABLE "TelegramManagedPostRescheduleBatchOperation" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "telegramChatId" TEXT,
  "clientCommandId" TEXT NOT NULL,
  "status" "TelegramRescheduleBatchStatus" NOT NULL DEFAULT 'PENDING',
  "total" INTEGER NOT NULL,
  "claimToken" TEXT,
  "dueAt" TIMESTAMP(3),
  "failures" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramManagedPostRescheduleBatchOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramManagedPostRescheduleBatchOperation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "TelegramManagedPostRescheduleBatchItem" (
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "postId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "expectedRevision" TIMESTAMP(3) NOT NULL,
  "originalScheduledAt" TIMESTAMP(3),
  "scheduleMode" TEXT,
  "sourceId" TEXT,
  "telegramUserId" TEXT,
  "oldMessageIds" TEXT[] NOT NULL,
  "resultRevision" TIMESTAMP(3),
  "resultScheduledAt" TIMESTAMP(3),
  "resultMessageIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "resultStage" TEXT,
  "errorCode" TEXT,
  "status" "TelegramRescheduleItemStatus" NOT NULL DEFAULT 'PENDING',
  CONSTRAINT "TelegramManagedPostRescheduleBatchItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramRescheduleBatchItem_operation_fkey" FOREIGN KEY ("operationId") REFERENCES "TelegramManagedPostRescheduleBatchOperation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TelegramRescheduleBatch_scope_command_key" ON "TelegramManagedPostRescheduleBatchOperation"("workspaceId","actorUserId","clientCommandId");
CREATE INDEX "TelegramRescheduleBatch_channel_status_idx" ON "TelegramManagedPostRescheduleBatchOperation"("workspaceId","channelId","status");
CREATE INDEX "TelegramRescheduleBatch_history_idx" ON "TelegramManagedPostRescheduleBatchOperation"("workspaceId","actorUserId","channelId","createdAt");
CREATE INDEX "TelegramRescheduleBatch_due_idx" ON "TelegramManagedPostRescheduleBatchOperation"("status","dueAt","id");
CREATE UNIQUE INDEX "TelegramRescheduleBatchItem_post_key" ON "TelegramManagedPostRescheduleBatchItem"("operationId","postId");
CREATE INDEX "TelegramRescheduleBatchItem_due_idx" ON "TelegramManagedPostRescheduleBatchItem"("operationId","status","position");
