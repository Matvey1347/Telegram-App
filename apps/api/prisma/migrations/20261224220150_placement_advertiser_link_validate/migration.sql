BEGIN;
SET LOCAL lock_timeout = '5s';

-- On its own, so the scan does not run under the locks of the migration before it.
ALTER TABLE "TelegramAdSalePlacement" VALIDATE CONSTRAINT "TelegramAdSalePlacement_advertiserLinkId_fkey";

COMMIT;
