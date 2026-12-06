CREATE TYPE "TelegramPublicChannelImportStatus" AS ENUM (
  'PENDING', 'RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED', 'CANCELLED'
);

ALTER TABLE "TelegramUserAccountIntegration" ADD COLUMN "publicChannelImportRetryAfter" TIMESTAMP(3);

CREATE TABLE "TelegramPublicChannelImportOperation" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" TEXT NOT NULL,
  "inputHash" VARCHAR(64) NOT NULL,
  "inputs" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "status" "TelegramPublicChannelImportStatus" NOT NULL DEFAULT 'PENDING',
  "total" INTEGER NOT NULL,
  "cursor" INTEGER NOT NULL DEFAULT 0,
  "items" JSONB NOT NULL DEFAULT '[]',
  "claimToken" TEXT,
  "dueAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramPublicChannelImportOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramPublicChannelImportOperation_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramPublicChannelImportOperation_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TelegramPublicChannelImport_scope_command_key"
  ON "TelegramPublicChannelImportOperation"("workspaceId", "actorUserId", "clientCommandId");
CREATE INDEX "TelegramPublicChannelImport_scope_updated_idx"
  ON "TelegramPublicChannelImportOperation"("workspaceId", "actorUserId", "updatedAt", "id");
CREATE INDEX "TelegramPublicChannelImport_due_idx"
  ON "TelegramPublicChannelImportOperation"("status", "dueAt", "id");
CREATE INDEX "TelegramPublicChannelImport_actor_idx"
  ON "TelegramPublicChannelImportOperation"("actorUserId");
