ALTER TABLE "TelegramAdCrmWorkspaceSettings"
ADD COLUMN "disabledAudienceTagKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
