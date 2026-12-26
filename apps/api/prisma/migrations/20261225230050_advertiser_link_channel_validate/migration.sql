BEGIN;
SET LOCAL lock_timeout = '5s';

-- On its own, so the scan does not run under the locks of the migration before it.
ALTER TABLE "TelegramAdvertiserLink" VALIDATE CONSTRAINT "TelegramAdvertiserLink_advertiserChannelId_fkey";

COMMIT;
