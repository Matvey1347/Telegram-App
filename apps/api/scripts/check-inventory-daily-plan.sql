-- With the plain duplicate gone, the unique key must still serve the
-- (workspaceId, telegramChannelId, date) lookup. Competing indexes are dropped
-- inside a transaction that is rolled back.
BEGIN;
DROP INDEX IF EXISTS tg_ad_inv_daily_ws_channel_date_idx;
DROP INDEX tg_ad_inv_daily_ws_date_idx;
DROP INDEX tg_ad_inv_daily_channel_date_idx;
SET LOCAL enable_seqscan = off;
EXPLAIN (FORMAT TEXT)
SELECT 1 FROM "TelegramAdInventoryDailySnapshot"
WHERE "workspaceId" = 'w' AND "telegramChannelId" = 'c' AND date = '2026-12-22';
ROLLBACK;
