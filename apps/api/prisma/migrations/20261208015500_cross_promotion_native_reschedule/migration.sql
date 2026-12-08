CREATE TABLE "CrossPromotionNativeRescheduleOperation" (
    "id" UUID NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "clientCommandId" TEXT NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "expectedPlanRevision" TIMESTAMP(3) NOT NULL,
    "changes" JSONB NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrossPromotionNativeRescheduleOperation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CrossPromotionNativeReschedule_command_key" ON "CrossPromotionNativeRescheduleOperation"("workspaceId", "actorUserId", "clientCommandId");
CREATE INDEX "CrossPromotionNativeReschedule_history_idx" ON "CrossPromotionNativeRescheduleOperation"("workspaceId", "actorUserId", "planId", "acceptedAt");
CREATE INDEX "CrossPromotionNativeReschedule_plan_idx" ON "CrossPromotionNativeRescheduleOperation"("workspaceId", "planId");
ALTER TABLE "CrossPromotionNativeRescheduleOperation" ADD CONSTRAINT "CrossPromotionNativeRescheduleOperation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TelegramManagedPostNativeRescheduleOperation"
    ADD COLUMN "vpOperationId" UUID,
    ADD COLUMN "vpPublicationId" TEXT,
    ADD COLUMN "resultPlanRevision" TIMESTAMP(3),
    ADD CONSTRAINT "TelegramNativeReschedule_vp_scope_check" CHECK (
      ("vpOperationId" IS NULL AND "vpPublicationId" IS NULL AND "resultPlanRevision" IS NULL)
      OR ("vpOperationId" IS NOT NULL AND "vpPublicationId" IS NOT NULL AND "adSaleId" IS NULL AND "adSalePlacementId" IS NULL)
    );
ALTER TABLE "TelegramManagedPostNativeRescheduleOperation" ADD CONSTRAINT "TelegramManagedPostNativeRescheduleOperation_vpOperationId_fkey" FOREIGN KEY ("vpOperationId") REFERENCES "CrossPromotionNativeRescheduleOperation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "TelegramNativeReschedule_vp_stage_idx" ON "TelegramManagedPostNativeRescheduleOperation"("vpOperationId", status);
CREATE UNIQUE INDEX "TelegramNativeReschedule_vp_post_key" ON "TelegramManagedPostNativeRescheduleOperation"("vpOperationId", "postId");
