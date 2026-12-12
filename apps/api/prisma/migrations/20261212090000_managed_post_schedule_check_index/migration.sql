-- The reconcile_due wake reads the earliest pending move read-back, and a
-- flood wait defers the other moves of an account due before its end. Only
-- posts with a planned read-back are indexed, so the index stays tiny.
-- CONCURRENTLY: the publication lane keeps writing managed posts while it is
-- built. It cannot run inside a transaction, so this file holds one statement.
-- If a build is interrupted, drop the INVALID index before re-running.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TelegramManagedPost_scheduleCheckAt_pending_idx"
ON "TelegramManagedPost"("scheduleCheckAt")
WHERE "scheduleCheckAt" IS NOT NULL;
