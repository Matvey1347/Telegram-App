BEGIN;

ALTER TABLE "TelegramChannelSourceAccess"
    ADD COLUMN "publishingOrder" INTEGER,
    ADD CONSTRAINT "TelegramChannelSourceAccess_bot_publishing_order_check"
        CHECK ("publishingOrder" IS NULL OR ("sourceType" = 'BOT' AND "publishingOrder" > 0));

CREATE UNIQUE INDEX "TelegramChannelSourceAccess_channelId_publishingOrder_key"
    ON "TelegramChannelSourceAccess" ("channelId", "publishingOrder");

COMMIT;
