-- Daily publication check: one persisted due instant per workspace and the
-- receipts of the report batches already delivered for the reported date.
ALTER TABLE "Workspace"
  ADD COLUMN "publicationCheckDueAt" TIMESTAMP(3),
  ADD COLUMN "publicationCheckSentKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "Workspace_publicationCheckDueAt_idx" ON "Workspace"("publicationCheckDueAt");

-- Arm the check only where a notification group is already linked. The first
-- run reports the previous local day and then moves to 09:00 workspace time.
UPDATE "Workspace"
SET "publicationCheckDueAt" = CURRENT_TIMESTAMP
WHERE "telegramNotificationChatId" IS NOT NULL;
