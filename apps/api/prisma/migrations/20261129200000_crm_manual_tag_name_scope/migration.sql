BEGIN;

CREATE UNIQUE INDEX "TelegramAdvertiserTag_workspaceId_manual_name_key"
ON "TelegramAdvertiserTag" ("workspaceId", "name")
WHERE "systemKey" IS NULL;

DROP INDEX "TelegramAdvertiserTag_workspaceId_name_key";

COMMIT;
