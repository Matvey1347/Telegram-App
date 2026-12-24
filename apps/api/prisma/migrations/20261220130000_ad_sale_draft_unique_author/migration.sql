-- r346: one sale draft per (workspace, author). Older duplicates are copied to
-- TelegramAdSaleDraftConflict (full payload kept) before the UNIQUE index.
CREATE TABLE "TelegramAdSaleDraftConflict" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "title" TEXT,
    "payload" JSONB NOT NULL,
    "originalCreatedAt" TIMESTAMP(3) NOT NULL,
    "originalUpdatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelegramAdSaleDraftConflict_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TelegramAdSaleDraftConflict_workspaceId_createdByUserId_idx"
ON "TelegramAdSaleDraftConflict"("workspaceId", "createdByUserId");

WITH ranked AS (
    SELECT *, ROW_NUMBER() OVER (
        PARTITION BY "workspaceId", "createdByUserId"
        ORDER BY "updatedAt" DESC, "createdAt" DESC, "id" DESC
    ) AS rn
    FROM "TelegramAdSaleDraft"
), moved AS (
    INSERT INTO "TelegramAdSaleDraftConflict"
        ("id", "workspaceId", "createdByUserId", "title", "payload", "originalCreatedAt", "originalUpdatedAt")
    SELECT "id", "workspaceId", "createdByUserId", "title", "payload", "createdAt", "updatedAt"
    FROM ranked WHERE rn > 1
    RETURNING "id"
)
DELETE FROM "TelegramAdSaleDraft" WHERE "id" IN (SELECT "id" FROM moved);

DROP INDEX "TelegramAdSaleDraft_workspaceId_createdByUserId_updatedAt_idx";

CREATE UNIQUE INDEX "TelegramAdSaleDraft_workspaceId_createdByUserId_key"
ON "TelegramAdSaleDraft"("workspaceId", "createdByUserId");
