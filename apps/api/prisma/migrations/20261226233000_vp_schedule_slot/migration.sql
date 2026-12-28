-- An advertising slot kept for mutual promotion: a new VP takes the nearest free one.
-- A column with a constant default is a catalogue-only change; a busy table fails the deploy instead of queueing publications.
BEGIN;
SET LOCAL lock_timeout = '2s';

ALTER TABLE "TelegramPublicationScheduleSlot"
  ADD COLUMN IF NOT EXISTS "isForVp" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
