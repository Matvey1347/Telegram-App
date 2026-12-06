-- Preserve the immutable analyzed content association on the existing queue row.
ALTER TABLE "TelegramLeadAnalysisQueue"
  ADD COLUMN "classificationOperationId" VARCHAR(100),
  ADD COLUMN "extractionOperationId" VARCHAR(100);
