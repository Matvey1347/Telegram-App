ALTER TABLE "AdCampaign" ADD COLUMN "workspaceCreativeId" TEXT;

CREATE INDEX "AdCampaign_workspaceCreativeId_idx" ON "AdCampaign"("workspaceCreativeId");

ALTER TABLE "AdCampaign" ADD CONSTRAINT "AdCampaign_workspaceCreativeId_fkey" FOREIGN KEY ("workspaceCreativeId") REFERENCES "WorkspaceCreative"("id") ON DELETE SET NULL ON UPDATE CASCADE;
