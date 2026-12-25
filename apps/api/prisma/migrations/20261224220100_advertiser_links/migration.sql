-- Links a client gave us to advertise, and which one each placement used.
CREATE TABLE "TelegramAdvertiserLink" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "advertiserId" TEXT NOT NULL,
    "channelName" VARCHAR(160) NOT NULL,
    "addedOn" DATE NOT NULL,
    "url" VARCHAR(512) NOT NULL,
    "normalizedUrl" VARCHAR(600) NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramAdvertiserLink_pkey" PRIMARY KEY ("id")
);

-- The table is new and empty, so its indexes and key lock nothing in use.
CREATE INDEX "TelegramAdvertiserLink_advertiserId_workspaceId_idx" ON "TelegramAdvertiserLink"("advertiserId", "workspaceId");
CREATE UNIQUE INDEX "TelegramAdvertiserLink_workspaceId_advertiserId_normalizedU_key" ON "TelegramAdvertiserLink"("workspaceId", "advertiserId", "normalizedUrl");
ALTER TABLE "TelegramAdvertiserLink" ADD CONSTRAINT "TelegramAdvertiserLink_advertiserId_workspaceId_fkey" FOREIGN KEY ("advertiserId", "workspaceId") REFERENCES "TelegramAdvertiser"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TelegramAdSalePlacement" ADD COLUMN "advertiserLinkId" TEXT;
-- Placements are in use: add the key NOT VALID, then validate without blocking writes.
ALTER TABLE "TelegramAdSalePlacement" ADD CONSTRAINT "TelegramAdSalePlacement_advertiserLinkId_fkey" FOREIGN KEY ("advertiserLinkId") REFERENCES "TelegramAdvertiserLink"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
ALTER TABLE "TelegramAdSalePlacement" VALIDATE CONSTRAINT "TelegramAdSalePlacement_advertiserLinkId_fkey";
