ALTER TABLE "CrossPromotionDirectStage"
  ADD COLUMN "draftFingerprint" VARCHAR(64),
  ADD COLUMN "scheduleAcceptedAt" TIMESTAMP(3);

CREATE INDEX "CrossPromotionDirectStage_managed_post_idx"
  ON "CrossPromotionDirectStage"("managedPostId", "phase");
