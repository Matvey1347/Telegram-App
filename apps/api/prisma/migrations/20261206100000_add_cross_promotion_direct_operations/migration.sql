CREATE TYPE "CrossPromotionDirectStagePhase" AS ENUM (
  'DRAFT', 'SCHEDULE', 'SCHEDULED', 'VERIFY', 'FAILED'
);

CREATE TABLE "CrossPromotionDirectOperation" (
  "id" UUID NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" UUID NOT NULL,
  "requestFingerprint" VARCHAR(64) NOT NULL,
  "planId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CrossPromotionDirectOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CrossPromotionDirectOperation_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CrossPromotionDirectOperation_scope_command_key"
  ON "CrossPromotionDirectOperation"("workspaceId", "actorUserId", "clientCommandId");
CREATE UNIQUE INDEX "CrossPromotionDirectOperation_scope_plan_key"
  ON "CrossPromotionDirectOperation"("workspaceId", "planId");
CREATE INDEX "CrossPromotionDirectOperation_scope_history_idx"
  ON "CrossPromotionDirectOperation"("workspaceId", "actorUserId", "createdAt", "id");

CREATE TABLE "CrossPromotionDirectStage" (
  "id" UUID NOT NULL,
  "operationId" UUID NOT NULL,
  "ordinal" INTEGER NOT NULL,
  "publicationId" TEXT NOT NULL,
  "telegramChannelId" TEXT NOT NULL,
  "bookedAt" TIMESTAMP(3) NOT NULL,
  "phase" "CrossPromotionDirectStagePhase" NOT NULL DEFAULT 'DRAFT',
  "managedPostId" TEXT,
  "dueAt" TIMESTAMP(3),
  "owner" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "errorCode" VARCHAR(64),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CrossPromotionDirectStage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CrossPromotionDirectStage_operationId_fkey"
    FOREIGN KEY ("operationId") REFERENCES "CrossPromotionDirectOperation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CrossPromotionDirectStage_counts_check"
    CHECK ("ordinal" BETWEEN 0 AND 99 AND "attempts" >= 0),
  CONSTRAINT "CrossPromotionDirectStage_due_check"
    CHECK (("phase" IN ('DRAFT', 'SCHEDULE')) = ("dueAt" IS NOT NULL)),
  CONSTRAINT "CrossPromotionDirectStage_owner_check"
    CHECK ("owner" IS NULL OR "dueAt" IS NOT NULL),
  CONSTRAINT "CrossPromotionDirectStage_post_check"
    CHECK (
      ("phase" = 'DRAFT' AND "managedPostId" IS NULL)
      OR ("phase" IN ('SCHEDULE', 'SCHEDULED', 'VERIFY') AND "managedPostId" IS NOT NULL)
      OR "phase" = 'FAILED'
    )
);

CREATE UNIQUE INDEX "CrossPromotionDirectStage_operation_ordinal_key"
  ON "CrossPromotionDirectStage"("operationId", "ordinal");
CREATE UNIQUE INDEX "CrossPromotionDirectStage_operation_slot_key"
  ON "CrossPromotionDirectStage"("operationId", "publicationId", "telegramChannelId");
CREATE INDEX "CrossPromotionDirectStage_due_idx"
  ON "CrossPromotionDirectStage"("dueAt", "bookedAt", "id") WHERE "dueAt" IS NOT NULL;
CREATE INDEX "CrossPromotionDirectStage_deadline_idx"
  ON "CrossPromotionDirectStage"("bookedAt", "dueAt", "id") WHERE "dueAt" IS NOT NULL;
