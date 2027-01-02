SET lock_timeout = '500ms';
ALTER TABLE "TelegramCrmConversation" ADD COLUMN "audienceReconcilePending" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "audienceReconcileRetryAt" TIMESTAMP(3), ADD COLUMN "audienceSuppressed" BOOLEAN NOT NULL DEFAULT false;
