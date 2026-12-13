-- Fail fast instead of queueing behind a long transaction on the live table:
-- a blocked ALTER would also block every later reader of managed posts.
-- Prisma does not wrap a migration in a transaction; SET LOCAL needs one.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The state of a level-triggered move: requested time, next read-back, a
-- request revision for compare-and-set, Telegram's last refusal, and every
-- time of the pending chain. Nullable or constant defaults: metadata-only, no
-- table rewrite. IF NOT EXISTS keeps a repeated run harmless.
ALTER TABLE "TelegramManagedPost"
  ADD COLUMN IF NOT EXISTS "scheduleTargetAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "scheduleCheckAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "scheduleIntentRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "scheduleIntentError" TEXT,
  ADD COLUMN IF NOT EXISTS "scheduleIntentTimes" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[];

COMMIT;
