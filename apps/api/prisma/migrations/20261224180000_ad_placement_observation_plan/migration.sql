-- Evidence belongs to a bought campaign or to an exchange plan, never both.
ALTER TABLE "AdPlacementObservation"
  ALTER COLUMN "adCampaignId" DROP NOT NULL,
  ADD COLUMN "crossPromotionPlanId" TEXT;

ALTER TABLE "AdPlacementObservation"
  ADD CONSTRAINT "AdPlacementObservation_one_subject"
  CHECK (("adCampaignId" IS NULL) <> ("crossPromotionPlanId" IS NULL));

ALTER TABLE "AdPlacementObservation"
  ADD CONSTRAINT "AdPlacementObservation_crossPromotionPlanId_fkey"
  FOREIGN KEY ("crossPromotionPlanId") REFERENCES "CrossPromotionPlan"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
