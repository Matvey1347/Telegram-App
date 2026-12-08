ALTER TABLE "TelegramManualSyncTarget" ADD COLUMN "postsFrom" TIMESTAMP(3), ADD COLUMN "inviteLinksCreatedFrom" TIMESTAMP(3);
UPDATE "TelegramManualSyncTarget" target SET "postsFrom"=channel."postsSyncFrom", "inviteLinksCreatedFrom"=channel."inviteLinksSyncFrom"
FROM "TelegramChannel" channel, "TelegramManualSyncOperation" operation
WHERE target."channelId"=channel.id AND target."operationId"=operation.id AND channel."workspaceId"=operation."workspaceId" AND target.status IN ('PENDING','RUNNING') AND target.section IN ('HISTORICAL_POSTS','INVITE_LINKS');
