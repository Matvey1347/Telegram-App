ALTER TABLE "TelegramAdvertiserTag" ADD COLUMN "audienceKey" TEXT;

UPDATE "TelegramAdvertiserTag"
SET "audienceKey" = "name"
WHERE "systemKey" IS NULL AND "name" IN ('внеш', 'внут');

CREATE UNIQUE INDEX "TelegramAdvertiserTag_workspaceId_audienceKey_key"
ON "TelegramAdvertiserTag" ("workspaceId", "audienceKey");
