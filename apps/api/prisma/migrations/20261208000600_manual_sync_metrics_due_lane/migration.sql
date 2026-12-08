ALTER TABLE "TelegramManualSyncTarget" ADD COLUMN "metricsDueAt" TIMESTAMP(3);
CREATE INDEX "TelegramManualSyncTarget_metrics_due_idx" ON "TelegramManualSyncTarget"("status", "metricsDueAt", id);
ALTER TABLE "TelegramManualSyncOperation" ADD CONSTRAINT "TelegramManualSyncOperation_sections_check" CHECK (
  (section::text='SELECTION' AND cardinality("selectedSections") BETWEEN 2 AND 4 AND "selectedSections" <@ ARRAY['PUBLIC_INFO','BROADCAST_STATS','POST_METRICS','OLDER_METRICS'])
  OR (section::text <> 'SELECTION' AND cardinality("selectedSections")=0)
);
ALTER TABLE "TelegramManualSyncTarget"
  DROP CONSTRAINT "TelegramManualSyncTarget_section_membership_check",
  ADD CONSTRAINT "TelegramManualSyncTarget_section_membership_check" CHECK (
    section::text IN ('PUBLIC_INFO','BROADCAST_STATS','POST_METRICS','OLDER_METRICS') AND
    ("operationSection"=section OR "operationSection"::text='SELECTION' OR ("operationSection"::text='PUBLIC_INFO_AND_STATS' AND section::text IN ('PUBLIC_INFO','BROADCAST_STATS')))
  ),
  ADD CONSTRAINT "TelegramManualSyncTarget_post_limit_check" CHECK ("postLimit" IS NULL OR "postLimit" BETWEEN 1 AND 10000),
  DROP CONSTRAINT "TelegramManualSyncTarget_active_check",
  ADD CONSTRAINT "TelegramManualSyncTarget_active_check" CHECK (
    (section::text='PUBLIC_INFO' AND "statsDueAt" IS NULL AND "metricsDueAt" IS NULL AND (
      (status='PENDING' AND "dueAt" IS NOT NULL AND "claimToken" IS NULL)
      OR (status='RUNNING' AND "dueAt" IS NOT NULL AND "claimToken" IS NOT NULL)
      OR (status IN ('SUCCESS','PARTIAL','FAILED','CANCELLED') AND "dueAt" IS NULL AND "claimToken" IS NULL)
    )) OR (section::text='BROADCAST_STATS' AND "dueAt" IS NULL AND "metricsDueAt" IS NULL AND (
      (status='PENDING' AND "statsDueAt" IS NOT NULL AND "claimToken" IS NULL)
      OR (status='RUNNING' AND "statsDueAt" IS NOT NULL AND "claimToken" IS NOT NULL)
      OR (status IN ('SUCCESS','PARTIAL','FAILED') AND "statsDueAt" IS NULL AND "claimToken" IS NULL)
      OR (status='CANCELLED' AND "claimToken" IS NULL)
    )) OR (section::text IN ('POST_METRICS','OLDER_METRICS') AND "dueAt" IS NULL AND "statsDueAt" IS NULL AND (
      (status='PENDING' AND "metricsDueAt" IS NOT NULL AND "claimToken" IS NULL)
      OR (status='RUNNING' AND "metricsDueAt" IS NOT NULL AND "claimToken" IS NOT NULL)
      OR (status IN ('SUCCESS','PARTIAL','FAILED') AND "metricsDueAt" IS NULL AND "claimToken" IS NULL)
      OR (status='CANCELLED' AND "claimToken" IS NULL)
    ))
  );
