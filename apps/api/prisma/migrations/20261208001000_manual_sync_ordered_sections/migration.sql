ALTER TABLE "TelegramManualSyncTarget" ADD COLUMN "blockedBySection" "TelegramManualSyncSection";
ALTER TABLE "TelegramManualSyncOperation" DROP CONSTRAINT "TelegramManualSyncOperation_sections_check", ADD CONSTRAINT "TelegramManualSyncOperation_sections_check" CHECK (
  (section::text='SELECTION' AND cardinality("selectedSections") BETWEEN 2 AND 6 AND "selectedSections" <@ ARRAY['PUBLIC_INFO','BROADCAST_STATS','POST_METRICS','OLDER_METRICS','HISTORICAL_POSTS','AUDIENCE_SNAPSHOT'])
  OR (section::text <> 'SELECTION' AND cardinality("selectedSections")=0)
);
ALTER TABLE "TelegramManualSyncTarget"
  DROP CONSTRAINT "TelegramManualSyncTarget_section_membership_check",
  ADD CONSTRAINT "TelegramManualSyncTarget_section_membership_check" CHECK (
    section::text IN ('PUBLIC_INFO','BROADCAST_STATS','POST_METRICS','OLDER_METRICS','HISTORICAL_POSTS','AUDIENCE_SNAPSHOT') AND
    ("operationSection"=section OR "operationSection"::text='SELECTION' OR ("operationSection"::text='PUBLIC_INFO_AND_STATS' AND section::text IN ('PUBLIC_INFO','BROADCAST_STATS')))
  ),
  DROP CONSTRAINT "TelegramManualSyncTarget_active_check",
  ADD CONSTRAINT "TelegramManualSyncTarget_active_check" CHECK (
    ("blockedBySection" IS NOT NULL AND "operationSection"::text='SELECTION' AND section<>"blockedBySection" AND status='PENDING' AND "claimToken" IS NULL AND "dueAt" IS NULL AND "statsDueAt" IS NULL AND "metricsDueAt" IS NULL)
    OR ("blockedBySection" IS NULL AND ((section::text='PUBLIC_INFO' AND "statsDueAt" IS NULL AND "metricsDueAt" IS NULL AND (
      (status='PENDING' AND "dueAt" IS NOT NULL AND "claimToken" IS NULL)
      OR (status='RUNNING' AND "dueAt" IS NOT NULL AND "claimToken" IS NOT NULL)
      OR (status IN ('SUCCESS','PARTIAL','FAILED','CANCELLED') AND "dueAt" IS NULL AND "claimToken" IS NULL)
    )) OR (section::text='BROADCAST_STATS' AND "dueAt" IS NULL AND "metricsDueAt" IS NULL AND (
      (status='PENDING' AND "statsDueAt" IS NOT NULL AND "claimToken" IS NULL)
      OR (status='RUNNING' AND "statsDueAt" IS NOT NULL AND "claimToken" IS NOT NULL)
      OR (status IN ('SUCCESS','PARTIAL','FAILED') AND "statsDueAt" IS NULL AND "claimToken" IS NULL)
      OR (status='CANCELLED' AND "claimToken" IS NULL)
    )) OR (section::text IN ('POST_METRICS','OLDER_METRICS','HISTORICAL_POSTS','AUDIENCE_SNAPSHOT') AND "dueAt" IS NULL AND "statsDueAt" IS NULL AND (
      (status='PENDING' AND "metricsDueAt" IS NOT NULL AND "claimToken" IS NULL)
      OR (status='RUNNING' AND "metricsDueAt" IS NOT NULL AND "claimToken" IS NOT NULL)
      OR (status IN ('SUCCESS','PARTIAL','FAILED') AND "metricsDueAt" IS NULL AND "claimToken" IS NULL)
      OR (status='CANCELLED' AND "claimToken" IS NULL)
    ))))
  );
