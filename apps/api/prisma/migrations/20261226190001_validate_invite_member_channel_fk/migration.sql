BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE "TelegramInviteLinkMember" VALIDATE CONSTRAINT "TelegramInviteLinkMember_telegramChannelId_fkey";
COMMIT;
