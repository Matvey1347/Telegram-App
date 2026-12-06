ALTER TABLE "TelegramAdSalePlacementNativeScheduleAck"
  ADD COLUMN "publicationCheckDueAt" TIMESTAMP(3),
  ADD COLUMN "publicationCheckOwner" TEXT,
  ADD COLUMN "publicationCheckAttempts" INTEGER NOT NULL DEFAULT 0;

UPDATE "TelegramAdSalePlacementNativeScheduleAck" ack
SET "publicationCheckDueAt" = GREATEST(ack."bookedAt" + INTERVAL '5 seconds', clock_timestamp() AT TIME ZONE 'UTC')
FROM "TelegramAdSalePlacementDraftScheduleOperation" operation
WHERE operation.id=ack."operationId" AND operation."workspaceId"=ack."workspaceId"
  AND operation."managedPostId"=ack."managedPostId" AND operation."bookedAt"=ack."bookedAt"
  AND operation.phase='SCHEDULED' AND operation."nativeUpdatesCheckpoint" IS NOT NULL
  AND ack."publicationVerifiedAt" IS NULL;

ALTER TABLE "TelegramAdSalePlacementNativeScheduleAck"
  ADD CONSTRAINT "AdPlacementNativePublicationDue_valid" CHECK (
    "publicationCheckAttempts" BETWEEN 0 AND 2
    AND ("publicationCheckOwner" IS NULL OR ("publicationCheckDueAt" IS NOT NULL AND "publicationCheckAttempts" > 0))
    AND ("publicationCheckDueAt" IS NULL OR "publicationCheckDueAt" >= "bookedAt")
    AND ("publicationVerifiedAt" IS NULL OR ("publicationCheckDueAt" IS NULL AND "publicationCheckOwner" IS NULL))
  );
CREATE INDEX "AdPlacementNativePublicationDue_idx"
  ON "TelegramAdSalePlacementNativeScheduleAck" ("publicationCheckDueAt", "operationId")
  WHERE "publicationVerifiedAt" IS NULL AND "publicationCheckDueAt" IS NOT NULL;
