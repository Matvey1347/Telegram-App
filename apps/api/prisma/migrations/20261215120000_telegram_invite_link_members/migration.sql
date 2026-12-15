CREATE TABLE "TelegramInviteLinkMember" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "telegramChannelId" TEXT NOT NULL,
    "inviteLinkId" TEXT NOT NULL,
    "telegramUserId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL,
    "leftAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramInviteLinkMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TelegramInviteLinkMember_inviteLinkId_telegramUserId_joinedAt_key" ON "TelegramInviteLinkMember"("inviteLinkId", "telegramUserId", "joinedAt");
CREATE INDEX "TelegramInviteLinkMember_channel_user_joined_idx" ON "TelegramInviteLinkMember"("workspaceId", "telegramChannelId", "telegramUserId", "joinedAt");
CREATE INDEX "TelegramInviteLinkMember_link_left_idx" ON "TelegramInviteLinkMember"("workspaceId", "inviteLinkId", "leftAt");

ALTER TABLE "TelegramInviteLinkMember" ADD CONSTRAINT "TelegramInviteLinkMember_inviteLinkId_fkey" FOREIGN KEY ("inviteLinkId") REFERENCES "TelegramInviteLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;
