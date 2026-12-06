CREATE TYPE "TelegramAdSaleCheckoutStagePhase" AS ENUM (
  'DRAFT', 'SCHEDULE', 'SCHEDULED', 'VERIFY', 'FAILED'
);

CREATE TABLE "TelegramAdSaleCheckoutOperation" (
  "id" UUID NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" TEXT NOT NULL,
  "requestFingerprint" VARCHAR(64) NOT NULL,
  "telegramAdSaleId" TEXT NOT NULL,
  "financeSkipped" BOOLEAN NOT NULL,
  "scheduledConfirmationStartedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramAdSaleCheckoutOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramAdSaleCheckoutOperation_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TelegramAdSaleCheckoutOperation_scope_command_key"
  ON "TelegramAdSaleCheckoutOperation"("workspaceId", "actorUserId", "clientCommandId");
CREATE UNIQUE INDEX "TelegramAdSaleCheckoutOperation_scope_sale_key"
  ON "TelegramAdSaleCheckoutOperation"("workspaceId", "telegramAdSaleId");
CREATE INDEX "TelegramAdSaleCheckoutOperation_scope_history_idx"
  ON "TelegramAdSaleCheckoutOperation"("workspaceId", "actorUserId", "createdAt", "id");

CREATE TABLE "TelegramAdSaleCheckoutStage" (
  "id" UUID NOT NULL,
  "operationId" UUID NOT NULL,
  "ordinal" INTEGER NOT NULL,
  "telegramAdSalePlacementId" TEXT NOT NULL,
  "telegramChannelId" TEXT NOT NULL,
  "bookedAt" TIMESTAMP(3) NOT NULL,
  "draft" JSONB,
  "managedPostId" TEXT,
  "phase" "TelegramAdSaleCheckoutStagePhase" NOT NULL DEFAULT 'DRAFT',
  "dueAt" TIMESTAMP(3),
  "owner" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "errorCode" VARCHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramAdSaleCheckoutStage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramAdSaleCheckoutStage_operationId_fkey"
    FOREIGN KEY ("operationId") REFERENCES "TelegramAdSaleCheckoutOperation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramAdSaleCheckoutStage_counts_check"
    CHECK ("ordinal" BETWEEN 0 AND 99 AND "attempts" >= 0),
  CONSTRAINT "TelegramAdSaleCheckoutStage_due_check"
    CHECK (("phase" IN ('DRAFT', 'SCHEDULE')) = ("dueAt" IS NOT NULL)),
  CONSTRAINT "TelegramAdSaleCheckoutStage_owner_check"
    CHECK ("owner" IS NULL OR "dueAt" IS NOT NULL),
  CONSTRAINT "TelegramAdSaleCheckoutStage_payload_check"
    CHECK (
      ("phase" = 'DRAFT' AND "draft" IS NOT NULL AND jsonb_typeof("draft") = 'object' AND "managedPostId" IS NULL)
      OR ("phase" IN ('SCHEDULE', 'SCHEDULED', 'VERIFY') AND "draft" IS NULL AND "managedPostId" IS NOT NULL)
      OR ("phase" = 'FAILED' AND "draft" IS NULL)
    ),
  CONSTRAINT "TelegramAdSaleCheckoutStage_error_code_check"
    CHECK ("errorCode" IS NULL OR "errorCode" ~ '^[A-Z][A-Z0-9_]{0,63}$')
);

CREATE UNIQUE INDEX "TelegramAdSaleCheckoutStage_operation_ordinal_key"
  ON "TelegramAdSaleCheckoutStage"("operationId", "ordinal");
CREATE UNIQUE INDEX "TelegramAdSaleCheckoutStage_operation_placement_key"
  ON "TelegramAdSaleCheckoutStage"("operationId", "telegramAdSalePlacementId");
CREATE INDEX "TelegramAdSaleCheckoutStage_due_idx"
  ON "TelegramAdSaleCheckoutStage"("dueAt", "bookedAt", "id") WHERE "dueAt" IS NOT NULL;
CREATE INDEX "TelegramAdSaleCheckoutStage_deadline_idx"
  ON "TelegramAdSaleCheckoutStage"("bookedAt", "dueAt", "id") WHERE "dueAt" IS NOT NULL;
