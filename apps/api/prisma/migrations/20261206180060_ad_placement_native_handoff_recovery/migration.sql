-- A retired writer may have projected an ACK after the earlier backfill.
CREATE INDEX "AdPlacementNativePublicationUnarmed_idx"
  ON "TelegramAdSalePlacementNativeScheduleAck" ("operationId")
  WHERE "publicationVerifiedAt" IS NULL AND "publicationCheckDueAt" IS NULL
    AND "publicationCheckAttempts" = 0;
