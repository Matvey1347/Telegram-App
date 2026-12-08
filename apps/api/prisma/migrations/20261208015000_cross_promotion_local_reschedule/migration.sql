CREATE TABLE "CrossPromotionLocalRescheduleReceipt" (
    "id" UUID NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "clientCommandId" TEXT NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "expectedPlanRevision" TIMESTAMP(3) NOT NULL,
    "resultPlanRevision" TIMESTAMP(3) NOT NULL,
    "changes" JSONB NOT NULL,
    "results" JSONB NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrossPromotionLocalRescheduleReceipt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CrossPromotionLocalReschedule_command_key" ON "CrossPromotionLocalRescheduleReceipt"("workspaceId", "actorUserId", "clientCommandId");
CREATE INDEX "CrossPromotionLocalReschedule_history_idx" ON "CrossPromotionLocalRescheduleReceipt"("workspaceId", "actorUserId", "planId", "acceptedAt");
ALTER TABLE "CrossPromotionLocalRescheduleReceipt" ADD CONSTRAINT "CrossPromotionLocalRescheduleReceipt_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "CrossPromotionPlan_placement_ids_gin_idx" ON "CrossPromotionPlan" USING GIN ("placementPostIds");
