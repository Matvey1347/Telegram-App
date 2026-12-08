ALTER TABLE "TelegramManagedPostNativeRescheduleOperation"
  ADD COLUMN "adSaleId" TEXT,
  ADD COLUMN "adSalePlacementId" TEXT,
  ADD COLUMN "expectedPlacementRevision" TIMESTAMP(3),
  ADD COLUMN "originalPlacementScheduledAt" TIMESTAMP(3),
  ADD COLUMN "priorNativeScheduleOperationId" UUID,
  ADD COLUMN "replacementNativeScheduleOperationId" UUID,
  ADD COLUMN "nativeUpdatesCheckpoint" JSONB,
  ADD COLUMN "nativeDispatchStartedAt" TIMESTAMP(3),
  ADD COLUMN "resultPlacementRevision" TIMESTAMP(3),
  ADD CONSTRAINT "TelegramNativeReschedule_placement_scope_check" CHECK (
    ("adSaleId" IS NULL AND "adSalePlacementId" IS NULL AND "expectedPlacementRevision" IS NULL AND "originalPlacementScheduledAt" IS NULL AND "replacementNativeScheduleOperationId" IS NULL AND "priorNativeScheduleOperationId" IS NULL AND "resultPlacementRevision" IS NULL)
    OR ("adSaleId" IS NOT NULL AND "adSalePlacementId" IS NOT NULL AND "expectedPlacementRevision" IS NOT NULL AND "originalPlacementScheduledAt" IS NOT NULL AND "replacementNativeScheduleOperationId" IS NOT NULL)
  );
CREATE INDEX "TelegramNativeReschedule_placement_status_idx" ON "TelegramManagedPostNativeRescheduleOperation"("workspaceId", "adSalePlacementId", status);
ALTER TABLE "TelegramAdSalePlacementDraftScheduleOperation" ADD COLUMN "supersededByOperationId" UUID, ADD COLUMN "replacementForNativeRescheduleId" TEXT;
CREATE UNIQUE INDEX "TelegramAdSalePlacementDraftScheduleOperation_replacementForNativeRescheduleId_key" ON "TelegramAdSalePlacementDraftScheduleOperation"("replacementForNativeRescheduleId");
