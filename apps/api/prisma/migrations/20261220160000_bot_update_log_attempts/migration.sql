-- Bounded retries of FAILED bot updates (R355).
ALTER TABLE "TelegramBotUpdateLog" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "TelegramSystemBotUpdateLog" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 1;
