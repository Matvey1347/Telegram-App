BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "TelegramAdPlacementPostPlan" AS ENUM ('LATER', 'NONE');
ALTER TABLE "TelegramAdSalePlacement" ADD COLUMN "postPlan" "TelegramAdPlacementPostPlan";

COMMIT;
