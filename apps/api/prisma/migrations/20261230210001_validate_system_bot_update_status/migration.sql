BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE "TelegramSystemBotUpdateLog"
  VALIDATE CONSTRAINT "TelegramSystemBotUpdateLog_status_check";
COMMIT;
