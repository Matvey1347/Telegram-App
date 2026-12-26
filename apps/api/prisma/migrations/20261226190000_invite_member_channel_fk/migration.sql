BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE "TelegramInviteLinkMember" ADD COLUMN "joinSource" TEXT;
ALTER TABLE "TelegramInviteLinkMember" ADD CONSTRAINT "TelegramInviteLinkMember_telegramChannelId_fkey" FOREIGN KEY ("telegramChannelId") REFERENCES "TelegramChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
COMMIT;
