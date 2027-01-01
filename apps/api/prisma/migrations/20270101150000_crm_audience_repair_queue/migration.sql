CREATE TABLE "TelegramCrmAudienceRepairJob" (
  "workspaceId" TEXT NOT NULL,
  "claimToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  CONSTRAINT "TelegramCrmAudienceRepairJob_pkey" PRIMARY KEY ("workspaceId"),
  CONSTRAINT "TelegramCrmAudienceRepairJob_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "TelegramCrmAudienceRepairJob_leaseUntil_idx" ON "TelegramCrmAudienceRepairJob"("leaseUntil");

-- Schedule only workspaces with conflicting ordinary audience assignments.
INSERT INTO "TelegramCrmAudienceRepairJob" ("workspaceId")
SELECT DISTINCT conflicts."workspaceId" FROM (
  SELECT a."workspaceId", a."advertiserId"
  FROM "TelegramAdvertiserTagAssignment" a
  JOIN "TelegramAdvertiserTag" t ON t.id = a."tagId" AND t."workspaceId" = a."workspaceId"
  WHERE t."audienceKey" IN ('внут', 'внеш') OR (t."audienceKey" IS NULL AND t."systemKey" IS NULL AND lower(t.name) IN ('внут', 'внеш'))
  GROUP BY a."workspaceId", a."advertiserId"
  HAVING bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внут') AND bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внеш')
  UNION ALL
  SELECT a."workspaceId", a."conversationId"
  FROM "TelegramCrmConversationTagAssignment" a
  JOIN "TelegramAdvertiserTag" t ON t.id = a."tagId" AND t."workspaceId" = a."workspaceId"
  WHERE t."audienceKey" IN ('внут', 'внеш') OR (t."audienceKey" IS NULL AND t."systemKey" IS NULL AND lower(t.name) IN ('внут', 'внеш'))
  GROUP BY a."workspaceId", a."conversationId"
  HAVING bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внут') AND bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внеш')
) conflicts
ON CONFLICT ("workspaceId") DO NOTHING;
