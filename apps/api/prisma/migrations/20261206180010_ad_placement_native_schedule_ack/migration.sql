CREATE TABLE "TelegramAdSalePlacementNativeScheduleAck" (
  "operationId" UUID PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "managedPostId" TEXT NOT NULL,
  "bookedAt" TIMESTAMP(3) NOT NULL,
  "postUpdatedAt" TIMESTAMP(3) NOT NULL,
  "sourceId" TEXT NOT NULL,
  "telegramChatId" TEXT NOT NULL,
  "telegramUserId" TEXT NOT NULL,
  "scheduledMessageIds" TEXT[] NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdPlacementNativeScheduleAck_ids_check"
    CHECK (cardinality("scheduledMessageIds") BETWEEN 1 AND 100)
);
CREATE INDEX "AdPlacementNativeScheduleAck_workspace_idx"
  ON "TelegramAdSalePlacementNativeScheduleAck" ("workspaceId");

ALTER TABLE "TelegramAdSalePlacementDraftScheduleOperation"
  ADD COLUMN "nativeDispatchStartedAt" TIMESTAMP(3);

CREATE INDEX "AdPlacementDraftSchedule_post_idx"
  ON "TelegramAdSalePlacementDraftScheduleOperation" ("workspaceId", "managedPostId");
