CREATE TABLE "TelegramAdSaleLocalEditReceipt" (
  id UUID PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" UUID NOT NULL,
  "telegramAdSaleId" TEXT NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "expectedSaleUpdatedAt" TIMESTAMP(3) NOT NULL,
  "resultSaleUpdatedAt" TIMESTAMP(3) NOT NULL CHECK ("resultSaleUpdatedAt">"expectedSaleUpdatedAt"),
  "metadataApplied" BOOLEAN NOT NULL,
  "paymentResults" JSONB NOT NULL CHECK (jsonb_typeof("paymentResults")='array' AND jsonb_array_length("paymentResults") BETWEEN 0 AND 20),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdSaleLocalEditReceipt_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK ("metadataApplied" OR jsonb_array_length("paymentResults")>0)
);
CREATE UNIQUE INDEX "AdSaleLocalEditReceipt_command_key" ON "TelegramAdSaleLocalEditReceipt" ("workspaceId","actorUserId","clientCommandId");
CREATE INDEX "AdSaleLocalEditReceipt_history_idx" ON "TelegramAdSaleLocalEditReceipt" ("workspaceId","actorUserId","createdAt",id);
