CREATE TABLE "TelegramManagedPostLocalRescheduleReceipt" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "clientCommandId" TEXT NOT NULL,
    "originalScheduledAt" TIMESTAMP(3) NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "expectedRevision" TIMESTAMP(3) NOT NULL,
    "resultRevision" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelegramManagedPostLocalRescheduleReceipt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TelegramLocalReschedule_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TelegramLocalReschedule_scope_command_key"
    ON "TelegramManagedPostLocalRescheduleReceipt" ("workspaceId", "actorUserId", "clientCommandId");
CREATE INDEX "TelegramLocalReschedule_scope_history_idx"
    ON "TelegramManagedPostLocalRescheduleReceipt" ("workspaceId", "actorUserId", "acceptedAt");
