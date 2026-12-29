BEGIN;

SET LOCAL lock_timeout = '2s';

ALTER TABLE "TelegramAdvertiserChannel"
  ADD COLUMN "leadUnitPrice" DECIMAL(24,8),
  ADD COLUMN "leadCurrency" VARCHAR(3);

COMMIT;
