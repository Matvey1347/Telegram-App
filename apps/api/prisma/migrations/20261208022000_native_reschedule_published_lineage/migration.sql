ALTER TABLE "TelegramManagedPostNativeRescheduleOperation"
  ADD COLUMN "publishedMessageIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "publishedAt" TIMESTAMP(3),
  ADD COLUMN "publicationVerifiedAt" TIMESTAMP(3),
  ADD CONSTRAINT "TelegramNativeReschedule_published_lineage_check" CHECK (
    (cardinality("publishedMessageIds") = 0 AND "publishedAt" IS NULL AND "publicationVerifiedAt" IS NULL)
    OR (cardinality("publishedMessageIds") > 0 AND "publishedAt" IS NOT NULL AND "publicationVerifiedAt" IS NOT NULL)
  );
