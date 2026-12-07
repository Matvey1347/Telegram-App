CREATE TYPE "TelegramNativeRescheduleStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'UNKNOWN', 'CANCELLED');
CREATE TABLE "TelegramManagedPostNativeRescheduleOperation" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "clientCommandId" TEXT NOT NULL,
  "originalScheduledAt" TIMESTAMP(3) NOT NULL,
  "scheduledAt" TIMESTAMP(3) NOT NULL,
  "expectedRevision" TIMESTAMP(3) NOT NULL,
  "sourceId" TEXT NOT NULL,
  "telegramChatId" TEXT NOT NULL,
  "telegramUserId" TEXT NOT NULL,
  "oldMessageIds" TEXT[] NOT NULL,
  "newMessageIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "resultRevision" TIMESTAMP(3),
  "status" "TelegramNativeRescheduleStatus" NOT NULL DEFAULT 'PENDING',
  "errorCode" TEXT,
  "claimToken" TEXT,
  "dueAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramManagedPostNativeRescheduleOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramManagedPostNativeRescheduleOperation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TelegramNativeReschedule_scope_command_key" ON "TelegramManagedPostNativeRescheduleOperation"("workspaceId", "actorUserId", "clientCommandId");
CREATE INDEX "TelegramNativeReschedule_post_status_idx" ON "TelegramManagedPostNativeRescheduleOperation"("workspaceId", "postId", "status");
CREATE INDEX "TelegramNativeReschedule_scope_history_idx" ON "TelegramManagedPostNativeRescheduleOperation"("workspaceId", "actorUserId", "acceptedAt");
CREATE INDEX "TelegramNativeReschedule_due_idx" ON "TelegramManagedPostNativeRescheduleOperation"("status", "dueAt", "id");
