BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "Promo" ADD COLUMN "postPlan" "TelegramAdPlacementPostPlan";

COMMIT;
