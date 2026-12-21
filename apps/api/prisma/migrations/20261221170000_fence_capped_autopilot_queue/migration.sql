ALTER TABLE "TelegramAiPostingSettings"
  ADD COLUMN "autopilotCappedNextRunAt" TIMESTAMP(3),
  ADD COLUMN "autopilotCappedLeaseExpiresAt" TIMESTAMP(3);
ALTER TABLE "TelegramAiPostingAutopilotRun"
  ADD COLUMN "generationLeaseOwner" TEXT;

UPDATE "TelegramAiPostingSettings"
SET "autopilotCappedNextRunAt" = COALESCE("autopilotNextRunAt", CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
    "autopilotCappedLeaseExpiresAt" = "autopilotLeaseExpiresAt",
    "autopilotNextRunAt" = NULL,
    "autopilotLeaseExpiresAt" = NULL
WHERE "autopilotLastSummary" ? 'cappedBatchRequest'
   OR ("autopilotLastSummary" -> 'batchRequest') ? 'runId'
   OR ("autopilotLastSummary" -> 'batchRequest') ? 'batchId';

ALTER TABLE "TelegramAiPostingSettings"
  ADD CONSTRAINT "TelegramAiPostingSettings_exclusive_due"
  CHECK ("autopilotCappedNextRunAt" IS NULL OR ("autopilotNextRunAt" IS NULL AND "autopilotLeaseExpiresAt" IS NULL));
CREATE INDEX "TelegramAiPostingSettings_capped_due_idx"
  ON "TelegramAiPostingSettings" ("autopilotEnabled", "autopilotCappedNextRunAt");
