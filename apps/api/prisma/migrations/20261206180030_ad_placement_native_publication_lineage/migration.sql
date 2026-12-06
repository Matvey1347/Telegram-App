-- Separate publication lineage from the historical scheduling acknowledgement.
ALTER TABLE "TelegramManagedPost"
  ADD COLUMN "nativeScheduleLineageRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "nativeSchedulePublicationVerifiedAt" TIMESTAMP(3);
-- Receipts admitted by the earlier writer have no checkpoint. Retain them
-- for explicit verification rather than allowing legacy guessed identities.
UPDATE "TelegramManagedPost" post
SET "nativeScheduleLineageRequired"=true
FROM "TelegramAdSalePlacementDraftScheduleOperation" operation
WHERE operation."nativeDispatchStartedAt" IS NOT NULL
  AND post.id=operation."managedPostId"
  AND post."workspaceId"=operation."workspaceId"
  AND post."telegramChannelId"=operation."telegramChannelId";

ALTER TABLE "TelegramManagedPost"
  ADD CONSTRAINT "ManagedPost_native_publication_marker_check"
  CHECK ("nativeSchedulePublicationVerifiedAt" IS NULL OR "nativeScheduleLineageRequired");

ALTER TABLE "TelegramAdSalePlacementNativeScheduleAck"
  ADD COLUMN "publishedMessageIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "publishedAt" TIMESTAMP(3),
  ADD COLUMN "publicationVerifiedAt" TIMESTAMP(3);
ALTER TABLE "TelegramAdSalePlacementNativeScheduleAck"
  ADD CONSTRAINT "AdPlacementNativeScheduleAck_publication_check" CHECK (
    ("publishedAt" IS NULL AND "publicationVerifiedAt" IS NULL AND cardinality("publishedMessageIds") = 0)
    OR ("publishedAt" IS NOT NULL AND "publicationVerifiedAt" IS NOT NULL
      AND cardinality("publishedMessageIds") = cardinality("scheduledMessageIds"))
  );

CREATE INDEX "AdPlacementNativeScheduleAck_published_ids_idx"
  ON "TelegramAdSalePlacementNativeScheduleAck" USING GIN ("publishedMessageIds")
  WHERE "publicationVerifiedAt" IS NOT NULL;
