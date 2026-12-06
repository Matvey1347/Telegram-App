-- The job row is the current projection; receipts survive subsequent generations.
ALTER TABLE "TelegramLeadHistoryJob" ADD COLUMN "generationId" UUID;

CREATE TABLE "TelegramLeadHistoryCommand" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" UUID NOT NULL,
  "generationId" UUID,
  "kind" VARCHAR(12) NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL,
  "response" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramLeadHistoryCommand_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramLeadHistoryCommand_kind_check" CHECK ("kind" IN ('START','PAUSE','RESUME')),
  CONSTRAINT "TelegramLeadHistoryCommand_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramLeadHistoryCommand_sourceId_workspaceId_fkey" FOREIGN KEY ("sourceId","workspaceId") REFERENCES "TelegramLeadSource"("id","workspaceId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TelegramLeadHistoryCommand_scope_command_key"
  ON "TelegramLeadHistoryCommand"("workspaceId","actorUserId","clientCommandId");
CREATE INDEX "TelegramLeadHistoryCommand_scope_createdAt_idx"
  ON "TelegramLeadHistoryCommand"("workspaceId","sourceId","actorUserId","createdAt","id");
