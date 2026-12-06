-- Distinguish a genuine material edit from provider instructions/model/version
-- changes without preserving a second copy of the analyzed text or links.
ALTER TABLE "TelegramLeadAnalysisQueue"
  ADD COLUMN "analysisInputHash" VARCHAR(64);
