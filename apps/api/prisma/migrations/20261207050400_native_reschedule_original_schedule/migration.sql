ALTER TABLE "TelegramManagedPostNativeRecovery"
    ADD COLUMN "originalScheduledAt" TIMESTAMP(3),
    ADD COLUMN "originalSourceId" TEXT;
