BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "CrossPromotionPlan"
  ADD COLUMN "deferredOwnOnly" BOOLEAN NOT NULL DEFAULT false;
COMMIT;
