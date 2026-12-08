CREATE TYPE "TelegramLeadRefreshStatus" AS ENUM ('PENDING','RUNNING','SUCCESS','FAILED','SKIPPED','CANCELLED');
CREATE TABLE "TelegramLeadRefreshOperation" (
  id UUID NOT NULL, "workspaceId" TEXT NOT NULL, "actorUserId" TEXT NOT NULL, "clientCommandId" UUID NOT NULL,
  "sourceId" TEXT, "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramLeadRefreshOperation_pkey" PRIMARY KEY (id),
  CONSTRAINT "TelegramLeadRefreshOperation_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TelegramLeadRefresh_scope_command_key" ON "TelegramLeadRefreshOperation" ("workspaceId","actorUserId","clientCommandId");
CREATE INDEX "TelegramLeadRefresh_history_idx" ON "TelegramLeadRefreshOperation" ("workspaceId","actorUserId","acceptedAt");
CREATE TABLE "TelegramLeadRefreshStage" (
  id UUID NOT NULL, "operationId" UUID NOT NULL, "sourceId" TEXT NOT NULL, "sourceTitle" TEXT NOT NULL,
  "bindingKey" VARCHAR(64), "accountId" TEXT, status "TelegramLeadRefreshStatus" NOT NULL DEFAULT 'PENDING',
  "beforeId" INTEGER, pages INTEGER NOT NULL DEFAULT 0, received INTEGER NOT NULL DEFAULT 0, truncated BOOLEAN NOT NULL DEFAULT FALSE,
  attempts INTEGER NOT NULL DEFAULT 0, "claimToken" UUID, "dueAt" TIMESTAMP(3), "updatedAt" TIMESTAMP(3) NOT NULL, "errorCode" VARCHAR(100),
  CONSTRAINT "TelegramLeadRefreshStage_pkey" PRIMARY KEY (id),
  CONSTRAINT "TelegramLeadRefreshStage_operation_fkey" FOREIGN KEY ("operationId") REFERENCES "TelegramLeadRefreshOperation"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramLeadRefreshStage_live_check" CHECK ((status IN ('PENDING','RUNNING')) = ("dueAt" IS NOT NULL)),
  CONSTRAINT "TelegramLeadRefreshStage_claim_check" CHECK ((status='RUNNING') = ("claimToken" IS NOT NULL)),
  CONSTRAINT "TelegramLeadRefreshStage_binding_check" CHECK (status NOT IN ('PENDING','RUNNING') OR ("bindingKey" IS NOT NULL AND "accountId" IS NOT NULL)),
  CONSTRAINT "TelegramLeadRefreshStage_pages_check" CHECK (pages BETWEEN 0 AND 10)
);
CREATE UNIQUE INDEX "TelegramLeadRefreshStage_source_key" ON "TelegramLeadRefreshStage" ("operationId","sourceId");
CREATE INDEX "TelegramLeadRefreshStage_due_idx" ON "TelegramLeadRefreshStage" (status,"dueAt",id);
CREATE INDEX "TelegramLeadRefreshStage_source_status_idx" ON "TelegramLeadRefreshStage" ("sourceId",status);
CREATE UNIQUE INDEX "TelegramLeadRefresh_active_source_key" ON "TelegramLeadRefreshStage" ("sourceId") WHERE status IN ('PENDING','RUNNING');
CREATE UNIQUE INDEX "TelegramLeadRefresh_running_account_key" ON "TelegramLeadRefreshStage" ("accountId") WHERE status='RUNNING';
