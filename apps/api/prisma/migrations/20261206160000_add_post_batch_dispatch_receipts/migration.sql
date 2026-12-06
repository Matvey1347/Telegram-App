CREATE TABLE "TelegramPostBatchDispatchReceipt" (
  "id" UUID NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" UUID NOT NULL,
  "requestFingerprint" VARCHAR(64) NOT NULL,
  "batchId" TEXT NOT NULL,
  "queuedDeliveries" INTEGER NOT NULL,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramPostBatchDispatchReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramPostBatchDispatchReceipt_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TelegramPostBatchDispatchReceipt_scope_command_key"
  ON "TelegramPostBatchDispatchReceipt"("workspaceId", "actorUserId", "clientCommandId");
CREATE UNIQUE INDEX "TelegramPostBatchDispatchReceipt_scope_batch_key"
  ON "TelegramPostBatchDispatchReceipt"("workspaceId", "batchId");
CREATE INDEX "TelegramPostBatchDispatchReceipt_history_idx"
  ON "TelegramPostBatchDispatchReceipt"("workspaceId", "actorUserId", "acceptedAt", "id");
