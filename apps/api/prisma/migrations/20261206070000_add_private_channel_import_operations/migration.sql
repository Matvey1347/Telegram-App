CREATE TYPE "TelegramPrivateChannelImportStatus" AS ENUM (
  'PENDING', 'RUNNING', 'AWAITING_APPROVAL', 'CHECK_REQUIRED', 'SUCCESS', 'FAILED', 'CANCELLED'
);

CREATE TABLE "TelegramPrivateChannelImportOperation" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" TEXT NOT NULL,
  "inputDigest" VARCHAR(64) NOT NULL,
  "inviteEncrypted" TEXT,
  "inviteIv" TEXT,
  "inviteAuthTag" TEXT,
  "status" "TelegramPrivateChannelImportStatus" NOT NULL DEFAULT 'PENDING',
  "checkOnly" BOOLEAN NOT NULL DEFAULT FALSE,
  "errorCode" TEXT,
  "channelId" TEXT,
  "claimToken" TEXT,
  "dueAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramPrivateChannelImportOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramPrivateChannelImportOperation_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramPrivateChannelImportOperation_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramPrivateChannelImport_due_state_check"
    CHECK (("status" IN ('PENDING', 'RUNNING', 'AWAITING_APPROVAL', 'CHECK_REQUIRED')) = ("dueAt" IS NOT NULL)),
  CONSTRAINT "TelegramPrivateChannelImport_claim_state_check"
    CHECK (("status" = 'RUNNING') = ("claimToken" IS NOT NULL)),
  CONSTRAINT "TelegramPrivateChannelImport_ciphertext_state_check"
    CHECK (num_nonnulls("inviteEncrypted", "inviteIv", "inviteAuthTag") =
      CASE WHEN "status" IN ('PENDING', 'RUNNING', 'AWAITING_APPROVAL', 'CHECK_REQUIRED') THEN 3 ELSE 0 END),
  CONSTRAINT "TelegramPrivateChannelImport_waiting_state_check"
    CHECK ("status" NOT IN ('AWAITING_APPROVAL', 'CHECK_REQUIRED') OR ("checkOnly" AND "dueAt" = "expiresAt"))
);

CREATE UNIQUE INDEX "TelegramPrivateChannelImport_scope_command_key"
  ON "TelegramPrivateChannelImportOperation"("workspaceId", "actorUserId", "clientCommandId");
CREATE INDEX "TelegramPrivateChannelImport_scope_updated_idx"
  ON "TelegramPrivateChannelImportOperation"("workspaceId", "actorUserId", "updatedAt", "id");
CREATE INDEX "TelegramPrivateChannelImport_due_idx"
  ON "TelegramPrivateChannelImportOperation"("status", "dueAt", "id");
CREATE INDEX "TelegramPrivateChannelImport_actor_idx"
  ON "TelegramPrivateChannelImportOperation"("actorUserId");
