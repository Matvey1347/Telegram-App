CREATE TYPE "TelegramCrmScheduleSyncStatus" AS ENUM ('PENDING','RUNNING','SUCCESS','FAILED','CANCELLED','PARTIAL','STALE');
CREATE TABLE "TelegramCrmScheduleSyncOperation"(
 "id" UUID NOT NULL,"workspaceId" TEXT NOT NULL,"actorUserId" TEXT NOT NULL,"clientCommandId" TEXT NOT NULL,
 "accountIds" TEXT[] NOT NULL,"acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "TelegramCrmScheduleSyncOperation_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "TelegramCrmScheduleSyncOp_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TelegramCrmScheduleSyncOp_command_key" ON "TelegramCrmScheduleSyncOperation" ("workspaceId","actorUserId","clientCommandId");
CREATE INDEX "TelegramCrmScheduleSyncOp_history_idx" ON "TelegramCrmScheduleSyncOperation" ("workspaceId","actorUserId","acceptedAt");
CREATE TABLE "TelegramCrmScheduleSyncAccount"(
 "id" UUID NOT NULL,"operationId" UUID NOT NULL,"accountId" TEXT NOT NULL,"accountLabel" TEXT NOT NULL,"bindingKey" VARCHAR(64) NOT NULL,
 "status" "TelegramCrmScheduleSyncStatus" NOT NULL DEFAULT 'PENDING',"claimToken" UUID,"dueAt" TIMESTAMP(3),"attempts" INTEGER NOT NULL DEFAULT 0,"errorCode" TEXT,"updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "TelegramCrmScheduleSyncAccount_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "TelegramCrmScheduleSyncAccount_operation_fkey" FOREIGN KEY ("operationId") REFERENCES "TelegramCrmScheduleSyncOperation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "TelegramCrmScheduleSyncAccount_live_check" CHECK (("status" IN ('PENDING','RUNNING')) = ("dueAt" IS NOT NULL)),
 CONSTRAINT "TelegramCrmScheduleSyncAccount_token_check" CHECK (("status"='RUNNING') = ("claimToken" IS NOT NULL))
);
CREATE UNIQUE INDEX "TelegramCrmScheduleSyncAccount_key" ON "TelegramCrmScheduleSyncAccount" ("operationId","accountId");
CREATE UNIQUE INDEX "TelegramCrmScheduleSyncAccount_active_key" ON "TelegramCrmScheduleSyncAccount" ("accountId") WHERE "status" IN ('PENDING','RUNNING');
CREATE INDEX "TelegramCrmScheduleSyncAccount_due_idx" ON "TelegramCrmScheduleSyncAccount" ("status","dueAt","id");
CREATE TABLE "TelegramCrmScheduleSyncTarget"(
 "id" UUID NOT NULL,"accountStageId" UUID NOT NULL,"conversationId" TEXT NOT NULL,"telegramUserId" TEXT NOT NULL,
 "status" "TelegramCrmScheduleSyncStatus" NOT NULL DEFAULT 'PENDING',"scheduledCount" INTEGER,"updated" BOOLEAN NOT NULL DEFAULT FALSE,"errorCode" TEXT,"checkedAt" TIMESTAMP(3),
 CONSTRAINT "TelegramCrmScheduleSyncTarget_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "TelegramCrmScheduleSyncTarget_account_fkey" FOREIGN KEY ("accountStageId") REFERENCES "TelegramCrmScheduleSyncAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "TelegramCrmScheduleSyncTarget_status_check" CHECK ("status" IN ('PENDING','SUCCESS','FAILED','CANCELLED','STALE'))
);
CREATE UNIQUE INDEX "TelegramCrmScheduleSyncTarget_key" ON "TelegramCrmScheduleSyncTarget" ("accountStageId","conversationId");
CREATE INDEX "TelegramCrmScheduleSyncTarget_due_idx" ON "TelegramCrmScheduleSyncTarget" ("accountStageId","status","conversationId");
