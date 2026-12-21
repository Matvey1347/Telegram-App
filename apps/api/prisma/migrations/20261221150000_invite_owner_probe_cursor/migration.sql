BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "TelegramChannel" ADD COLUMN "inviteOwnerProbeAfterId" TEXT;

COMMIT;
