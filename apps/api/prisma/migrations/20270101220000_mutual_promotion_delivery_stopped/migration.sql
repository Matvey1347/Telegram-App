-- No automatic delivery sends such a post any more: a person publishes it.
ALTER TABLE "MutualPromotionPostDelivery" ADD COLUMN "stoppedAt" TIMESTAMP(3);
