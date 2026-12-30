BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE "TelegramSystemBotUpdateLog"
  ADD CONSTRAINT "TelegramSystemBotUpdateLog_status_check"
  CHECK ("status" IN ('PROCESSING', 'PROCESSED', 'FAILED')) NOT VALID;
COMMIT;
