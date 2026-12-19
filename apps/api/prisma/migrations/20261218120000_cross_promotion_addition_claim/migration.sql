BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "CrossPromotionPlan"
  ADD COLUMN "claimType" TEXT,
  ADD COLUMN "claimToken" TEXT,
  ADD COLUMN "claimPreviousStatus" "CrossPromotionPlanStatus";
COMMIT;
