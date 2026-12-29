BEGIN;

SET LOCAL lock_timeout = '2s';

ALTER TABLE "TelegramAdvertiser"
  ADD COLUMN "leadUnitPrice" DECIMAL(24,8),
  ADD COLUMN "leadCurrency" VARCHAR(3);

COMMIT;
