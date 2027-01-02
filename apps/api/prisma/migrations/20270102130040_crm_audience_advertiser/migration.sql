SET lock_timeout = '500ms';
ALTER TABLE "TelegramAdvertiser" ADD COLUMN "audienceSuppressed" BOOLEAN NOT NULL DEFAULT false;
