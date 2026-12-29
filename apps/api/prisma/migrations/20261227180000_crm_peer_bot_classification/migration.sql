SET lock_timeout = '2s';
ALTER TABLE "TelegramCrmPeer" ADD COLUMN "isBot" BOOLEAN;
RESET lock_timeout;
