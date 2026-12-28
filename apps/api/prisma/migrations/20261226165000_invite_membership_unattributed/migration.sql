BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE "TelegramInviteLinkMember" ALTER COLUMN "inviteLinkId" DROP NOT NULL;
ALTER TABLE "TelegramInviteLinkMember" ADD COLUMN "joinSource" TEXT;
COMMIT;
