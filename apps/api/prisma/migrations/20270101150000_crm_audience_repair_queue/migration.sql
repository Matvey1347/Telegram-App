CREATE TABLE "TelegramCrmAudienceRepairJob" (
  "workspaceId" TEXT NOT NULL,
  "claimToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "revision" INTEGER NOT NULL DEFAULT 0,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "passesRemaining" INTEGER NOT NULL DEFAULT 0,
  "recheckAfter" TIMESTAMP(3),
  CONSTRAINT "TelegramCrmAudienceRepairJob_pkey" PRIMARY KEY ("workspaceId"),
  CONSTRAINT "TelegramCrmAudienceRepairJob_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "TelegramCrmAudienceRepairJob_leaseUntil_idx" ON "TelegramCrmAudienceRepairJob"("leaseUntil");

CREATE TABLE "TelegramCrmAudiencePurchaseRetry" (
  "workspaceId" TEXT NOT NULL,
  "advertiserId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "TelegramCrmAudiencePurchaseRetry_pkey" PRIMARY KEY ("workspaceId", "advertiserId"),
  CONSTRAINT "TelegramCrmAudiencePurchaseRetry_advertiser_fkey"
    FOREIGN KEY ("advertiserId", "workspaceId") REFERENCES "TelegramAdvertiser"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Recheck after the old application instances have finished rolling out.
INSERT INTO "TelegramCrmAudienceRepairJob" ("workspaceId", "passesRemaining")
SELECT t."workspaceId", 2 FROM "TelegramAdvertiserTag" t
WHERE t."audienceKey" IN ('внут', 'внеш') OR (t."audienceKey" IS NULL AND t."systemKey" IS NULL AND lower(t.name) IN ('внут', 'внеш'))
GROUP BY t."workspaceId"
HAVING bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внут') AND bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внеш')
ON CONFLICT ("workspaceId") DO NOTHING;
