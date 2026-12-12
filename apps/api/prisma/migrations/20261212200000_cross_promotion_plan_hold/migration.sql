-- A request outside a job marks the plan it is changing (task 27, step 6в-3).
-- A new table only: no existing row is read or rewritten.
-- The foreign key takes a lock on the plan table that waits for open writers
-- and makes later writers wait behind it: fail fast instead of queueing.
-- Prisma does not wrap a migration in a transaction; SET LOCAL needs one.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE "CrossPromotionPlanHold" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "heldUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrossPromotionPlanHold_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CrossPromotionPlanHold_planId_idx" ON "CrossPromotionPlanHold"("planId");

ALTER TABLE "CrossPromotionPlanHold" ADD CONSTRAINT "CrossPromotionPlanHold_planId_fkey" FOREIGN KEY ("planId") REFERENCES "CrossPromotionPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
