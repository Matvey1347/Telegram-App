CREATE TYPE "AdPlacementEvidenceSource" AS ENUM ('PUBLIC_FORWARD', 'SEARCH', 'MANUAL_LINK');
CREATE TYPE "AdPlacementAvailability" AS ENUM ('AVAILABLE', 'UNAVAILABLE');

CREATE TABLE "AdPlacementObservation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "adCampaignId" TEXT NOT NULL,
    "source" "AdPlacementEvidenceSource" NOT NULL,
    "observedChannelTgId" TEXT NOT NULL,
    "observedMessageId" INTEGER NOT NULL,
    "messageDate" TIMESTAMP(3),
    "firstObservedAt" TIMESTAMP(3) NOT NULL,
    "lastObservedAt" TIMESTAMP(3) NOT NULL,
    "availability" "AdPlacementAvailability" NOT NULL DEFAULT 'AVAILABLE',
    CONSTRAINT "AdPlacementObservation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AdPlacementObservation_workspaceId_observedChannelTgId_observedMessageId_key" ON "AdPlacementObservation"("workspaceId", "observedChannelTgId", "observedMessageId");
CREATE INDEX "AdPlacementObservation_workspaceId_adCampaignId_idx" ON "AdPlacementObservation"("workspaceId", "adCampaignId");

ALTER TABLE "AdPlacementObservation" ADD CONSTRAINT "AdPlacementObservation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdPlacementObservation" ADD CONSTRAINT "AdPlacementObservation_adCampaignId_fkey" FOREIGN KEY ("adCampaignId") REFERENCES "AdCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
