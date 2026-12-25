-- Publications of a mutual promotion whose post is added later (9937).
-- A new table only: no existing row is read or rewritten.
-- The foreign key takes a lock on the plan table that waits for open writers
-- and makes later writers wait behind it: fail fast instead of queueing.
-- Prisma does not wrap a migration in a transaction; SET LOCAL needs one.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "CrossPromotionPendingSide" AS ENUM ('MINE', 'PARTNER');

CREATE TABLE "CrossPromotionPendingPlacement" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "side" "CrossPromotionPendingSide" NOT NULL,
    "placements" JSONB NOT NULL DEFAULT '[]',
    "targetChannelId" TEXT,
    "placementPostIds" JSONB NOT NULL DEFAULT '[]',
    "resolvedAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrossPromotionPendingPlacement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CrossPromotionPendingPlacement_one_end_check" CHECK ("resolvedAt" IS NULL OR "dismissedAt" IS NULL)
);

CREATE UNIQUE INDEX "CrossPromotionPendingPlacement_planId_clientId_key" ON "CrossPromotionPendingPlacement"("planId", "clientId");

ALTER TABLE "CrossPromotionPendingPlacement" ADD CONSTRAINT "CrossPromotionPendingPlacement_planId_fkey" FOREIGN KEY ("planId") REFERENCES "CrossPromotionPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
