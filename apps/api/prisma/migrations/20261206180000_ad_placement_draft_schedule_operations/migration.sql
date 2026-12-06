CREATE TYPE "TelegramAdSalePlacementDraftSchedulePhase" AS ENUM (
  'DRAFT', 'SCHEDULE', 'SCHEDULED', 'VERIFY', 'FAILED'
);

CREATE TABLE "TelegramAdSalePlacementDraftScheduleOperation" (
  "id" UUID NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" UUID NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL,
  "telegramAdSaleId" TEXT NOT NULL,
  "telegramAdSalePlacementId" TEXT NOT NULL,
  "telegramChannelId" TEXT NOT NULL,
  "bookedAt" TIMESTAMP(3) NOT NULL,
  "expectedUpdatedAt" TIMESTAMP(3) NOT NULL,
  "telegramAdProductId" TEXT,
  "timezone" TEXT NOT NULL,
  "topDurationMinutesSnapshot" INTEGER,
  "feedDurationHoursSnapshot" INTEGER,
  "deleteAfterHoursSnapshot" INTEGER,
  "isPermanentSnapshot" BOOLEAN NOT NULL,
  "draft" JSONB,
  "managedPostId" TEXT,
  "attachedPlacementUpdatedAt" TIMESTAMP(3),
  "attachedPostUpdatedAt" TIMESTAMP(3),
  "attachedPostContentHash" VARCHAR(64),
  "resultPlacementUpdatedAt" TIMESTAMP(3),
  "resultPostUpdatedAt" TIMESTAMP(3),
  "phase" "TelegramAdSalePlacementDraftSchedulePhase" NOT NULL DEFAULT 'DRAFT',
  "dueAt" TIMESTAMP(3),
  "owner" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "errorCode" VARCHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AdPlacementDraftSchedule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AdPlacementDraftSchedule_workspace_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AdPlacementDraftSchedule_attempts_check" CHECK ("attempts" >= 0),
  CONSTRAINT "AdPlacementDraftSchedule_due_check"
    CHECK (("phase" IN ('DRAFT', 'SCHEDULE')) = ("dueAt" IS NOT NULL)),
  CONSTRAINT "AdPlacementDraftSchedule_owner_check"
    CHECK ("owner" IS NULL OR "dueAt" IS NOT NULL),
  CONSTRAINT "AdPlacementDraftSchedule_draft_check"
    CHECK (("phase" = 'DRAFT' AND "draft" IS NOT NULL AND jsonb_typeof("draft") = 'object' AND "managedPostId" IS NULL)
      OR ("phase" <> 'DRAFT' AND "draft" IS NULL)),
  CONSTRAINT "AdPlacementDraftSchedule_attachment_check"
    CHECK ((("managedPostId" IS NULL AND "attachedPlacementUpdatedAt" IS NULL AND "attachedPostUpdatedAt" IS NULL AND "attachedPostContentHash" IS NULL)
          OR ("managedPostId" IS NOT NULL AND "attachedPlacementUpdatedAt" IS NOT NULL AND "attachedPostUpdatedAt" IS NOT NULL AND "attachedPostContentHash" IS NOT NULL))
      AND ("phase" NOT IN ('SCHEDULE','SCHEDULED','VERIFY') OR "managedPostId" IS NOT NULL)),
  CONSTRAINT "AdPlacementDraftSchedule_result_check"
    CHECK (("phase" = 'SCHEDULED' AND "resultPlacementUpdatedAt" IS NOT NULL AND "resultPostUpdatedAt" IS NOT NULL)
      OR ("phase" <> 'SCHEDULED' AND "resultPlacementUpdatedAt" IS NULL AND "resultPostUpdatedAt" IS NULL)),
  CONSTRAINT "AdPlacementDraftSchedule_hash_check"
    CHECK ("requestHash" ~ '^[0-9a-f]{64}$' AND
      ("attachedPostContentHash" IS NULL OR "attachedPostContentHash" ~ '^[0-9a-f]{64}$')),
  CONSTRAINT "AdPlacementDraftSchedule_error_check"
    CHECK ("errorCode" IS NULL OR "errorCode" ~ '^[A-Z][A-Z0-9_]{0,63}$')
);

CREATE UNIQUE INDEX "AdPlacementDraftSchedule_scope_command_key"
  ON "TelegramAdSalePlacementDraftScheduleOperation"("workspaceId", "actorUserId", "clientCommandId");
CREATE UNIQUE INDEX "AdPlacementDraftSchedule_active_placement_key"
  ON "TelegramAdSalePlacementDraftScheduleOperation"("workspaceId", "telegramAdSalePlacementId")
  WHERE "phase" IN ('DRAFT','SCHEDULE','VERIFY');
CREATE INDEX "AdPlacementDraftSchedule_due_idx"
  ON "TelegramAdSalePlacementDraftScheduleOperation"("dueAt","bookedAt","id") WHERE "dueAt" IS NOT NULL;
CREATE INDEX "AdPlacementDraftSchedule_deadline_idx"
  ON "TelegramAdSalePlacementDraftScheduleOperation"("bookedAt","dueAt","id") WHERE "dueAt" IS NOT NULL;
CREATE INDEX "AdPlacementDraftSchedule_history_idx"
  ON "TelegramAdSalePlacementDraftScheduleOperation"("workspaceId","actorUserId","createdAt","id");
