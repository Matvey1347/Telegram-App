-- Additive receipt; no old binary reads or writes this table.
CREATE TABLE "TelegramAdSalePlacementEditReceipt" (
  "id" UUID NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" UUID NOT NULL,
  "telegramAdSaleId" TEXT NOT NULL,
  "telegramAdSalePlacementId" TEXT NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL,
  "expectedUpdatedAt" TIMESTAMP(3) NOT NULL,
  "resultUpdatedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramAdSalePlacementEditReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramAdSalePlacementEditReceipt_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AdSalePlacementEditReceipt_scope_command_key"
  ON "TelegramAdSalePlacementEditReceipt"("workspaceId", "actorUserId", "clientCommandId");
