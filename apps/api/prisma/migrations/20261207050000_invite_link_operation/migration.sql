CREATE TYPE "TelegramInviteLinkStagePhase" AS ENUM ('PENDING','PREPARING','STARTED','ACKED','SUCCESS','FAILED','UNKNOWN','CANCELLED');
CREATE TABLE "TelegramInviteLinkOperation" (
  "id" UUID PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "actorUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "clientCommandId" TEXT NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "InviteLinkOperation_command_key" ON "TelegramInviteLinkOperation"("workspaceId","actorUserId","clientCommandId");
CREATE INDEX "InviteLinkOperation_history_idx" ON "TelegramInviteLinkOperation"("workspaceId","actorUserId","createdAt","id");
CREATE INDEX "TelegramInviteLinkOperation_actorUserId_idx" ON "TelegramInviteLinkOperation"("actorUserId");
CREATE TABLE "TelegramInviteLinkStage" (
  "id" UUID PRIMARY KEY,
  "operationId" UUID NOT NULL REFERENCES "TelegramInviteLinkOperation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "ordinal" INT NOT NULL CHECK ("ordinal" BETWEEN 0 AND 99),
  "channelId" TEXT NOT NULL,
  "telegramChatId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "telegramUserId" TEXT NOT NULL,
  "title" VARCHAR(32) NOT NULL CHECK (length("title") > 0),
  "requestNeeded" BOOLEAN NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "usageLimit" INT CHECK ("usageLimit" > 0),
  "monthlyFeeStars" INT CHECK ("monthlyFeeStars" > 0),
  "phase" "TelegramInviteLinkStagePhase" NOT NULL DEFAULT 'PENDING',
  "dueAt" TIMESTAMP(3),
  "owner" TEXT,
  "attempts" INT NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN 0 AND 4),
  "projectionAttempts" INT NOT NULL DEFAULT 0 CHECK ("projectionAttempts" BETWEEN 0 AND 4),
  "receipt" JSONB,
  "resultId" TEXT,
  "errorCode" VARCHAR(64),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("phase" IN ('PENDING','PREPARING','STARTED','ACKED')) = ("dueAt" IS NOT NULL)),
  CHECK (("phase" NOT IN ('PREPARING','STARTED')) OR "owner" IS NOT NULL),
  CHECK (("phase" NOT IN ('ACKED','SUCCESS')) OR "receipt" IS NOT NULL),
  CHECK (("phase" = 'SUCCESS') = ("resultId" IS NOT NULL)),
  CHECK (("phase" NOT IN ('FAILED','UNKNOWN')) OR "errorCode" IS NOT NULL)
);
CREATE UNIQUE INDEX "InviteLinkStage_ordinal_key" ON "TelegramInviteLinkStage"("operationId","ordinal");
CREATE INDEX "InviteLinkStage_due_idx" ON "TelegramInviteLinkStage"("phase","dueAt","id");
