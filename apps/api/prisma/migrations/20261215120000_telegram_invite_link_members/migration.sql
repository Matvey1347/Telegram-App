CREATE TABLE "TelegramInviteLinkMember" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "telegramChannelId" TEXT NOT NULL,
    "inviteLinkId" TEXT NOT NULL,
    "telegramUserId" TEXT NOT NULL,
    "joinEventId" BIGINT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL,
    "leftEventId" BIGINT,
    "leftAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramInviteLinkMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TelegramInviteLinkMember_channel_join_event_key" ON "TelegramInviteLinkMember"("telegramChannelId", "joinEventId");
CREATE INDEX "TelegramInviteLinkMember_channel_user_open_idx" ON "TelegramInviteLinkMember"("telegramChannelId", "telegramUserId", "leftAt");
CREATE INDEX "TelegramInviteLinkMember_link_left_idx" ON "TelegramInviteLinkMember"("workspaceId", "inviteLinkId", "leftAt");

ALTER TABLE "TelegramInviteLinkMember" ADD CONSTRAINT "TelegramInviteLinkMember_inviteLinkId_fkey" FOREIGN KEY ("inviteLinkId") REFERENCES "TelegramInviteLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;
