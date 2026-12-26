-- Channels we only place ads for, kept apart from our own "TelegramChannel".
-- Two new empty tables; the only existing table touched is "Workspace", for the
-- moment it takes to add a foreign key from an empty table.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE "TelegramPlacementChannel" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "telegramChatId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "username" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramPlacementChannel_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TelegramPlacementChannelAccess" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceType" "TelegramSourceType" NOT NULL,
    "canManageInviteLinks" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramPlacementChannelAccess_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TelegramPlacementChannel_workspaceId_telegramChatId_key" ON "TelegramPlacementChannel"("workspaceId", "telegramChatId");
CREATE UNIQUE INDEX "TelegramPlacementChannel_id_workspaceId_key" ON "TelegramPlacementChannel"("id", "workspaceId");
CREATE INDEX "TelegramPlacementChannel_telegramChatId_idx" ON "TelegramPlacementChannel"("telegramChatId");
CREATE UNIQUE INDEX "TelegramPlacementChannelAccess_channelId_sourceId_sourceTyp_key" ON "TelegramPlacementChannelAccess"("channelId", "sourceId", "sourceType");
CREATE INDEX "TelegramPlacementChannelAccess_channelId_workspaceId_idx" ON "TelegramPlacementChannelAccess"("channelId", "workspaceId");
CREATE INDEX "TelegramPlacementChannelAccess_workspaceId_sourceId_sourceT_idx" ON "TelegramPlacementChannelAccess"("workspaceId", "sourceId", "sourceType");

ALTER TABLE "TelegramPlacementChannel" ADD CONSTRAINT "TelegramPlacementChannel_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TelegramPlacementChannelAccess" ADD CONSTRAINT "TelegramPlacementChannelAccess_channelId_workspaceId_fkey" FOREIGN KEY ("channelId", "workspaceId") REFERENCES "TelegramPlacementChannel"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
