ALTER TABLE "TelegramAdSalePlacementNativeScheduleAck"
  ADD COLUMN "manualPublicationCheckOwner" TEXT,
  ADD COLUMN "manualPublicationCheckUntil" TIMESTAMP(3),
  ADD CONSTRAINT "AdPlacementNativePublicationManualLease_valid" CHECK (
    ("manualPublicationCheckOwner" IS NULL) = ("manualPublicationCheckUntil" IS NULL)
    AND ("publicationVerifiedAt" IS NULL OR "manualPublicationCheckOwner" IS NULL)
  );
DROP INDEX "AdPlacementNativePublicationDue_idx";
CREATE INDEX "AdPlacementNativePublicationDue_idx"
  ON "TelegramAdSalePlacementNativeScheduleAck"
  (GREATEST("publicationCheckDueAt", "manualPublicationCheckUntil"), "operationId")
  WHERE "publicationVerifiedAt" IS NULL AND "publicationCheckDueAt" IS NOT NULL;
