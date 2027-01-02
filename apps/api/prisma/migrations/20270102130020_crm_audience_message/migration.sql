SET lock_timeout = '500ms';
ALTER TABLE "TelegramCrmMessage" ADD COLUMN "audiencePending" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "audienceRetryAt" TIMESTAMP(3);
