CREATE TYPE "TelegramAdSalePriceBatchPhase" AS ENUM ('PENDING','SUCCESS','FAILED','CANCELLED');
CREATE TABLE "TelegramAdSalePriceBatchOperation" (
  id UUID PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" UUID NOT NULL,
  "telegramAdSaleId" TEXT NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "saleSnapshotHash" VARCHAR(64) NOT NULL CHECK ("saleSnapshotHash" ~ '^[0-9a-f]{64}$'),
  "expectedSaleUpdatedAt" TIMESTAMP(3) NOT NULL,
  "currentSaleUpdatedAt" TIMESTAMP(3) NOT NULL CHECK ("currentSaleUpdatedAt" >= "expectedSaleUpdatedAt"),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdSalePriceBatch_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AdSalePriceBatch_command_key" ON "TelegramAdSalePriceBatchOperation" ("workspaceId","actorUserId","clientCommandId");
CREATE INDEX "AdSalePriceBatch_history_idx" ON "TelegramAdSalePriceBatchOperation" ("workspaceId","actorUserId","createdAt",id);
CREATE TABLE "TelegramAdSalePriceBatchStage" (
  id UUID PRIMARY KEY,
  "operationId" UUID NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 99),
  "telegramAdSalePlacementId" TEXT NOT NULL,
  "telegramChannelId" TEXT NOT NULL,
  "expectedUpdatedAt" TIMESTAMP(3) NOT NULL,
  "targetSnapshotHash" VARCHAR(64) NOT NULL CHECK ("targetSnapshotHash" ~ '^[0-9a-f]{64}$'),
  "agreedPrice" VARCHAR(64) NOT NULL CHECK ("agreedPrice" ~ '^(0|[1-9][0-9]*)([.][0-9]+)?$'),
  phase "TelegramAdSalePriceBatchPhase" NOT NULL DEFAULT 'PENDING',
  "dueAt" TIMESTAMP(3),
  owner TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  "resultUpdatedAt" TIMESTAMP(3),
  "errorCode" VARCHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdSalePriceBatchStage_operation_fkey" FOREIGN KEY ("operationId") REFERENCES "TelegramAdSalePriceBatchOperation"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK ((phase='PENDING')=("dueAt" IS NOT NULL)),
  CHECK (owner IS NULL OR (phase='PENDING' AND attempts>0)),
  CHECK ((phase='SUCCESS')=("resultUpdatedAt" IS NOT NULL)),
  CHECK ("resultUpdatedAt" IS NULL OR "resultUpdatedAt">"expectedUpdatedAt"),
  CHECK ((phase='FAILED')=("errorCode" IS NOT NULL)),
  CHECK ("errorCode" IS NULL OR "errorCode" ~ '^[A-Z][A-Z0-9_]{0,63}$')
);
CREATE UNIQUE INDEX "AdSalePriceBatchStage_ordinal_key" ON "TelegramAdSalePriceBatchStage" ("operationId",ordinal);
CREATE UNIQUE INDEX "AdSalePriceBatchStage_placement_key" ON "TelegramAdSalePriceBatchStage" ("operationId","telegramAdSalePlacementId");
CREATE INDEX "AdSalePriceBatchStage_due_idx" ON "TelegramAdSalePriceBatchStage" ("dueAt","operationId",ordinal) WHERE phase='PENDING';
