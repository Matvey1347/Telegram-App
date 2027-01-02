SET lock_timeout = '500ms';
CREATE TABLE "TelegramCrmAudienceBackfillJob" (
  "workspaceId" TEXT NOT NULL PRIMARY KEY REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "startedAt" TIMESTAMP(3),
  "cursorSentAt" TIMESTAMP(3), "cursorId" TEXT,
  "reconcileCursor" TEXT, "reconcileDone" BOOLEAN NOT NULL DEFAULT false, "reconciled" INTEGER NOT NULL DEFAULT 0,
  "scanned" INTEGER NOT NULL DEFAULT 0, "currentCpm" INTEGER NOT NULL DEFAULT 0,
  "approximateViews" INTEGER NOT NULL DEFAULT 0, "deferred" INTEGER NOT NULL DEFAULT 0,
  "claimToken" TEXT, "leaseUntil" TIMESTAMP(3), "finishedAt" TIMESTAMP(3)
);
CREATE INDEX "TelegramCrmAudienceBackfillJob_finishedAt_leaseUntil_idx" ON "TelegramCrmAudienceBackfillJob" ("finishedAt", "leaseUntil");
-- The new application starts the rollout window after all indexes exist.
INSERT INTO "TelegramCrmAudienceBackfillJob" ("workspaceId")
SELECT t."workspaceId" FROM "TelegramAdvertiserTag" t
WHERE t."systemKey" IS NULL AND (t."audienceKey" IN ('внут', 'внеш') OR (t."audienceKey" IS NULL AND lower(t.name) IN ('внут', 'внеш')))
GROUP BY t."workspaceId" HAVING count(DISTINCT COALESCE(t."audienceKey", lower(t.name))) = 2;
