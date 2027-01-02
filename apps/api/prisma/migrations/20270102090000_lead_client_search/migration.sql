-- Clients found by the search agent: whose side they are on, what they advertise,
-- and when the agent looks at a source again. Nullable or constant defaults: no table rewrite.
ALTER TABLE "TelegramLeadCandidate"
  ADD COLUMN "audience" VARCHAR(16),
  ADD COLUMN "productName" VARCHAR(300);

ALTER TABLE "TelegramLeadSource"
  ADD COLUMN "searchCheckedAt" TIMESTAMP(3),
  ADD COLUMN "searchNextAt" TIMESTAMP(3),
  ADD COLUMN "searchEmptyRuns" INTEGER NOT NULL DEFAULT 0;
