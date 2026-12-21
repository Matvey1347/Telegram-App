BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "TelegramChannel"
  ADD COLUMN "organicBotPublicationNotificationsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TelegramManagedPost"
  ADD COLUMN "organicBotPublicationReportDueAt" TIMESTAMP(3),
  ADD COLUMN "organicBotPublicationAcceptedSlot" TIMESTAMP(3),
  ADD COLUMN "organicBotPublicationReportAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "TelegramManagedPostSendOperation"
  ADD COLUMN "telegramPublishedAt" TIMESTAMP(3);

CREATE INDEX "TelegramManagedPost_organicBotReportDue_idx"
  ON "TelegramManagedPost" ("organicBotPublicationReportDueAt")
  WHERE "organicBotPublicationReportDueAt" IS NOT NULL;
COMMIT;
