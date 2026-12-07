CREATE TABLE "TelegramMixedChannelImportOperation" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" TEXT NOT NULL,
  "inputHash" VARCHAR(64) NOT NULL,
  "total" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramMixedChannelImportOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramMixedChannelImportOperation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramMixedChannelImportOperation_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TelegramMixedChannelImport_scope_command_key" ON "TelegramMixedChannelImportOperation"("workspaceId", "actorUserId", "clientCommandId");
CREATE INDEX "TelegramMixedChannelImport_scope_history_idx" ON "TelegramMixedChannelImportOperation"("workspaceId", "actorUserId", "createdAt", "id");
CREATE INDEX "TelegramMixedChannelImport_actor_idx" ON "TelegramMixedChannelImportOperation"("actorUserId");
ALTER TABLE "TelegramPublicChannelImportOperation" ADD COLUMN "mixedImportId" TEXT;
ALTER TABLE "TelegramPrivateChannelImportOperation" ADD COLUMN "mixedImportId" TEXT, ADD COLUMN "mixedIndex" INTEGER;
CREATE INDEX "TelegramPublicChannelImport_mixed_idx" ON "TelegramPublicChannelImportOperation"("mixedImportId");
CREATE INDEX "TelegramPrivateChannelImport_mixed_idx" ON "TelegramPrivateChannelImportOperation"("mixedImportId");
ALTER TABLE "TelegramPublicChannelImportOperation" ADD CONSTRAINT "TelegramPublicChannelImportOperation_mixedImportId_fkey" FOREIGN KEY ("mixedImportId") REFERENCES "TelegramMixedChannelImportOperation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TelegramPrivateChannelImportOperation" ADD CONSTRAINT "TelegramPrivateChannelImportOperation_mixedImportId_fkey" FOREIGN KEY ("mixedImportId") REFERENCES "TelegramMixedChannelImportOperation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
