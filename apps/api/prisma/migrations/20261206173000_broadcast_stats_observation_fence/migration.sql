-- Global attempt freshness across UTC snapshot days; older installations'
-- latest snapshot timestamp remains the initial fence until first observation.
ALTER TABLE "TelegramChannel"
  ADD COLUMN "lastBroadcastStatsObservedAt" TIMESTAMP(3);
