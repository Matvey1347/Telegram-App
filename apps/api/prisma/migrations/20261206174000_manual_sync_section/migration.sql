CREATE TYPE "TelegramManualSyncSection" AS ENUM ('PUBLIC_INFO', 'BROADCAST_STATS');

ALTER TABLE "TelegramManualSyncOperation"
  ADD COLUMN "section" "TelegramManualSyncSection" NOT NULL DEFAULT 'PUBLIC_INFO';
CREATE UNIQUE INDEX "TelegramManualSyncOperation_id_section_key"
  ON "TelegramManualSyncOperation"("id", "section");

-- Keep the public-info due column readable by H-A workers. Stats work is
-- invisible to old claims and timers during the application rolling upgrade.
ALTER TABLE "TelegramManualSyncTarget"
  ADD COLUMN "section" "TelegramManualSyncSection" NOT NULL DEFAULT 'PUBLIC_INFO',
  ADD COLUMN "statsDueAt" TIMESTAMP(3),
  DROP CONSTRAINT "TelegramManualSyncTarget_operationId_fkey",
  ADD CONSTRAINT "TelegramManualSyncTarget_operation_section_fkey"
    FOREIGN KEY ("operationId", "section") REFERENCES "TelegramManualSyncOperation"("id", "section") ON DELETE CASCADE ON UPDATE RESTRICT,
  DROP CONSTRAINT "TelegramManualSyncTarget_active_check",
  ADD CONSTRAINT "TelegramManualSyncTarget_active_check" CHECK (
    ("section" = 'PUBLIC_INFO' AND "statsDueAt" IS NULL AND (
      ("status" = 'PENDING' AND "dueAt" IS NOT NULL AND "claimToken" IS NULL)
      OR ("status" = 'RUNNING' AND "dueAt" IS NOT NULL AND "claimToken" IS NOT NULL)
      OR ("status" IN ('SUCCESS','PARTIAL','FAILED','CANCELLED') AND "dueAt" IS NULL AND "claimToken" IS NULL)
    ))
    OR ("section" = 'BROADCAST_STATS' AND "dueAt" IS NULL AND (
      ("status" = 'PENDING' AND "statsDueAt" IS NOT NULL AND "claimToken" IS NULL)
      OR ("status" = 'RUNNING' AND "statsDueAt" IS NOT NULL AND "claimToken" IS NOT NULL)
      OR ("status" IN ('SUCCESS','PARTIAL','FAILED') AND "statsDueAt" IS NULL AND "claimToken" IS NULL)
      -- H-A cancellation does not know about the stats marker. Only this
      -- terminal status may retain it; current due queries exclude it.
      OR ("status" = 'CANCELLED' AND "claimToken" IS NULL)
    ))
  );
CREATE INDEX "TelegramManualSyncTarget_stats_due_idx"
  ON "TelegramManualSyncTarget"("status", "statsDueAt", "id");
