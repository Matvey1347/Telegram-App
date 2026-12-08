CREATE TYPE "CrossPromotionLegacyMutationStatus" AS ENUM ('RUNNING','SUCCESS','FAILED','UNKNOWN','CANCELLED');
CREATE TABLE "CrossPromotionLegacyMutation" (
  "id" UUID NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "expectedPlanRevision" TIMESTAMP(3) NOT NULL,
  "status" "CrossPromotionLegacyMutationStatus" NOT NULL DEFAULT 'RUNNING',
  "effectStartedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "CrossPromotionLegacyMutation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CrossPromotionLegacyMutation_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CrossPromotionLegacyMutation_active_plan_key" ON "CrossPromotionLegacyMutation"("workspaceId","planId") WHERE status IN ('RUNNING','UNKNOWN');
CREATE INDEX "CrossPromotionLegacyMutation_plan_status_idx" ON "CrossPromotionLegacyMutation"("workspaceId","planId",status);
CREATE INDEX "CrossPromotionLegacyMutation_history_idx" ON "CrossPromotionLegacyMutation"("workspaceId","actorUserId","planId","createdAt");
