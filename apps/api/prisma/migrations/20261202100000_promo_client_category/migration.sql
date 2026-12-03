ALTER TABLE "Promo" ADD COLUMN "isClient" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "Promo_workspaceId_isClient_archivedAt_idx" ON "Promo"("workspaceId", "isClient", "archivedAt");
