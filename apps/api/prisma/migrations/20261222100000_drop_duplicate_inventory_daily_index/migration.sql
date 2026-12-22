-- The unique index tg_ad_inv_daily_ws_channel_date_key has the same columns and
-- order and serves the same lookups; only the plain duplicate is removed.
DROP INDEX CONCURRENTLY IF EXISTS "tg_ad_inv_daily_ws_channel_date_idx";
