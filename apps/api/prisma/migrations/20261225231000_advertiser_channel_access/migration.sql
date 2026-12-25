BEGIN;
SET LOCAL lock_timeout = '5s';

-- Whether an account of the workspace can make links in the client's channel, as last seen.
CREATE TYPE "TelegramAdvertiserChannelAccess" AS ENUM ('ADMIN', 'NONE');
ALTER TABLE "TelegramAdvertiserChannel" ADD COLUMN "access" "TelegramAdvertiserChannelAccess", ADD COLUMN "accessCheckedAt" TIMESTAMP(3);

COMMIT;
