SET lock_timeout = '2s';
ALTER TABLE "TelegramAdvertiser" ADD COLUMN "isAutoCreated" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "isManuallyModified" BOOLEAN NOT NULL DEFAULT false;
RESET lock_timeout;
