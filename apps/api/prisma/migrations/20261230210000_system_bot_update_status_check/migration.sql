ALTER TABLE "TelegramSystemBotUpdateLog"
  ADD CONSTRAINT "TelegramSystemBotUpdateLog_status_check"
  CHECK ("status" IN ('PROCESSING', 'PROCESSED', 'FAILED')) NOT VALID;

ALTER TABLE "TelegramSystemBotUpdateLog"
  VALIDATE CONSTRAINT "TelegramSystemBotUpdateLog_status_check";
