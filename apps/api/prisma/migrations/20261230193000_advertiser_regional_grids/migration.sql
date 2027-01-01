CREATE TABLE "TelegramAdvertiserRegionalGrid" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "advertiserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramAdvertiserRegionalGrid_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramAdvertiserRegionalGrid_advertiserId_workspaceId_fkey"
    FOREIGN KEY ("advertiserId", "workspaceId") REFERENCES "TelegramAdvertiser"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "TelegramAdvertiserRegionalGridEntry" (
  "id" TEXT NOT NULL,
  "gridId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "linkId" TEXT NOT NULL,
  "region" VARCHAR(160) NOT NULL,
  "verificationStatus" VARCHAR(16) NOT NULL,
  "position" INTEGER NOT NULL,
  "isPrimary" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "TelegramAdvertiserRegionalGridEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramAdvertiserRegionalGridEntry_gridId_fkey" FOREIGN KEY ("gridId") REFERENCES "TelegramAdvertiserRegionalGrid"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramAdvertiserRegionalGridEntry_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "TelegramAdvertiserChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramAdvertiserRegionalGridEntry_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "TelegramAdvertiserLink"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "TelegramAdvertiserRegionalGrid_advertiserId_workspaceId_idx" ON "TelegramAdvertiserRegionalGrid"("advertiserId", "workspaceId");
CREATE UNIQUE INDEX "TelegramAdvertiserRegionalGridEntry_gridId_channelId_key" ON "TelegramAdvertiserRegionalGridEntry"("gridId", "channelId");
CREATE UNIQUE INDEX "TelegramAdvertiserRegionalGridEntry_gridId_position_key" ON "TelegramAdvertiserRegionalGridEntry"("gridId", "position");
CREATE UNIQUE INDEX "TelegramAdvertiserRegionalGridEntry_one_primary" ON "TelegramAdvertiserRegionalGridEntry"("gridId") WHERE "isPrimary";
CREATE INDEX "TelegramAdvertiserRegionalGridEntry_channelId_idx" ON "TelegramAdvertiserRegionalGridEntry"("channelId");
CREATE INDEX "TelegramAdvertiserRegionalGridEntry_linkId_idx" ON "TelegramAdvertiserRegionalGridEntry"("linkId");

CREATE TABLE "TelegramAdvertiserRegionalDraft" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "advertiserId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramAdvertiserRegionalDraft_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramAdvertiserRegionalDraft_advertiserId_workspaceId_fkey" FOREIGN KEY ("advertiserId", "workspaceId") REFERENCES "TelegramAdvertiser"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "TelegramAdvertiserRegionalDraftEntry" (
  "id" TEXT NOT NULL,
  "draftId" TEXT NOT NULL,
  "url" VARCHAR(512) NOT NULL,
  "normalizedUrl" VARCHAR(600) NOT NULL,
  "telegramTitle" VARCHAR(160),
  "telegramChatId" TEXT,
  "verificationStatus" VARCHAR(16) NOT NULL,
  CONSTRAINT "TelegramAdvertiserRegionalDraftEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramAdvertiserRegionalDraftEntry_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "TelegramAdvertiserRegionalDraft"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "RegionalDraft_client_expiry_idx" ON "TelegramAdvertiserRegionalDraft"("advertiserId", "workspaceId", "expiresAt");
CREATE UNIQUE INDEX "TelegramAdvertiserRegionalDraftEntry_draftId_normalizedUrl_key" ON "TelegramAdvertiserRegionalDraftEntry"("draftId", "normalizedUrl");
