-- r343 (backend-16): per-day totals are computed in the workspace zone, so the zone is part of the key.
-- Existing rows keep the legacy '' zone: no unverified zone is assigned, they never match a real zone
-- and are recomputed on demand.
ALTER TABLE "DashboardBotRequestDay" ADD COLUMN "timezone" VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE "DashboardBotRequestDay" DROP CONSTRAINT "DashboardBotRequestDay_pkey";
ALTER TABLE "DashboardBotRequestDay" ADD CONSTRAINT "DashboardBotRequestDay_pkey" PRIMARY KEY ("workspaceId", "timezone", "day");
