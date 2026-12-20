-- r347 (database-05): FK on workspace and author. Policy: a draft is personal
-- and workspace-scoped, so deleting the workspace or the author deletes it.
-- Orphans (workspace or author already gone) are copied with their full payload
-- to TelegramAdSaleDraftConflict before removal.
INSERT INTO "TelegramAdSaleDraftConflict"
    ("id", "workspaceId", "createdByUserId", "title", "payload", "originalCreatedAt", "originalUpdatedAt")
SELECT d."id", d."workspaceId", d."createdByUserId", d."title", d."payload", d."createdAt", d."updatedAt"
FROM "TelegramAdSaleDraft" d
WHERE NOT EXISTS (SELECT 1 FROM "Workspace" w WHERE w."id" = d."workspaceId")
   OR NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = d."createdByUserId")
ON CONFLICT ("id") DO NOTHING;

DELETE FROM "TelegramAdSaleDraft" d
WHERE NOT EXISTS (SELECT 1 FROM "Workspace" w WHERE w."id" = d."workspaceId")
   OR NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = d."createdByUserId");

ALTER TABLE "TelegramAdSaleDraft"
    ADD CONSTRAINT "TelegramAdSaleDraft_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TelegramAdSaleDraft"
    ADD CONSTRAINT "TelegramAdSaleDraft_createdByUserId_fkey"
    FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
