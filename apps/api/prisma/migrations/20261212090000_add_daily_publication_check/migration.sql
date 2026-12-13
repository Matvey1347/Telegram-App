-- Daily publication check: one persisted due instant per workspace and the
-- receipts of the report batches already delivered for the reported date.
ALTER TABLE "Workspace"
  ADD COLUMN "publicationCheckDueAt" TIMESTAMP(3),
  ADD COLUMN "publicationCheckSentKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "Workspace_publicationCheckDueAt_idx" ON "Workspace"("publicationCheckDueAt");

-- Arm the check only where a notification group is already linked, at the next
-- 09:00 in the workspace time zone, so a deploy never posts a report at night.
-- An unknown zone name falls back to UTC instead of failing the migration.
UPDATE "Workspace" AS w
SET "publicationCheckDueAt" = (
  (
    date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE z.tz)
    + CASE
        WHEN (CURRENT_TIMESTAMP AT TIME ZONE z.tz)::time < TIME '09:00' THEN INTERVAL '9 hours'
        ELSE INTERVAL '1 day 9 hours'
      END
  ) AT TIME ZONE z.tz
) AT TIME ZONE 'UTC'
FROM (
  SELECT
    id,
    CASE
      WHEN EXISTS (SELECT 1 FROM pg_timezone_names AS n WHERE n.name = "Workspace"."timezone")
        THEN "timezone"
      ELSE 'UTC'
    END AS tz
  FROM "Workspace"
) AS z
WHERE z.id = w.id AND w."telegramNotificationChatId" IS NOT NULL;
