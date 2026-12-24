-- A workspace's own AI provider account; the server key stays the fallback.
CREATE TABLE "AiProviderConnection" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "secretEncrypted" TEXT NOT NULL,
    "secretIv" TEXT NOT NULL,
    "secretAuthTag" TEXT NOT NULL,
    "hint" VARCHAR(100) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastError" VARCHAR(64),
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiProviderConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiProviderConnection_workspaceId_kind_key" ON "AiProviderConnection"("workspaceId", "kind");

ALTER TABLE "AiProviderConnection" ADD CONSTRAINT "AiProviderConnection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
