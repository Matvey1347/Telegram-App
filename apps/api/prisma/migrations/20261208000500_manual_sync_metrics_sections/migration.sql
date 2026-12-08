ALTER TYPE "TelegramManualSyncSection" ADD VALUE 'POST_METRICS';
ALTER TYPE "TelegramManualSyncSection" ADD VALUE 'OLDER_METRICS';
ALTER TYPE "TelegramManualSyncSection" ADD VALUE 'SELECTION';
ALTER TABLE "TelegramManualSyncOperation" ADD COLUMN "selectedSections" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "TelegramManualSyncTarget" ADD COLUMN "postLimit" INTEGER;
