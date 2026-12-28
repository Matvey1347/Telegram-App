CREATE TABLE "PromoLeadType" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "iconId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PromoLeadType_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PromoLeadType_workspaceId_nameKey_key" ON "PromoLeadType"("workspaceId", "nameKey");
CREATE INDEX "PromoLeadType_iconId_idx" ON "PromoLeadType"("iconId");
ALTER TABLE "PromoLeadType" ADD CONSTRAINT "PromoLeadType_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromoLeadType" ADD CONSTRAINT "PromoLeadType_iconId_fkey" FOREIGN KEY ("iconId") REFERENCES "Icon"("id") ON DELETE SET NULL ON UPDATE CASCADE;
