-- «Оплата будет позже»: the account the money of an unpaid deal is expected on.
-- A nullable column with no default, index or foreign key: a catalogue-only change that
-- neither rewrites nor scans the table. The account is a hint, so one that was archived
-- or deleted later needs no cleanup here.
-- IF NOT EXISTS: a local database may have the column from the earlier name of this migration.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "TelegramAdSale" ADD COLUMN IF NOT EXISTS "expectedAccountId" TEXT;

COMMIT;
