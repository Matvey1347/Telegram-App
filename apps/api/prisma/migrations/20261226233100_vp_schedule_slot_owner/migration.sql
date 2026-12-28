-- The owner's order for one slot of one schedule, by primary key: no other workspace changes. It can be changed in the schedule.
-- A row held by someone else fails the deploy instead of waiting without a limit.
BEGIN;
SET LOCAL lock_timeout = '2s';

UPDATE "TelegramPublicationScheduleSlot" SET "isForVp" = true
WHERE "id" = 'cmvsbjspz0je90knd2v1lr6v1' AND "kind" = 'AD' AND "time" = '14:10';

COMMIT;
