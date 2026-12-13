-- The reconcile_due wake reads the earliest pending move read-back, a flood
-- wait defers the other moves of an account due before its end, and every run
-- clears what is left of the intent of published posts. Only posts with a
-- move intent are indexed, so the index stays tiny.
-- CONCURRENTLY: the publication lane keeps writing managed posts while it is
-- built. It cannot run inside a transaction, so this file holds one statement.
-- An interrupted build leaves an INVALID index that a re-run skips: check
-- pg_index.indisvalid after deploy (docs/telegram/PUBLICATION_RELIABILITY.md).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TelegramManagedPost_scheduleCheckAt_pending_idx"
ON "TelegramManagedPost"("scheduleCheckAt")
WHERE "scheduleTargetAt" IS NOT NULL;
