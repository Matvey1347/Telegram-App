CREATE TYPE "TelegramPrivateChannelJoinPhase" AS ENUM (
  'STARTED', 'UNKNOWN', 'PENDING_APPROVAL', 'REJECTED', 'CONFIRMED'
);

CREATE TABLE "TelegramPrivateChannelJoinKey" (
  "id" INTEGER NOT NULL,
  "fingerprint" VARCHAR(64) NOT NULL,
  CONSTRAINT "TelegramPrivateChannelJoinKey_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramPrivateChannelJoinKey_singleton_check" CHECK ("id" = 1)
);

CREATE TABLE "TelegramPrivateChannelJoinJournal" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "telegramUserId" TEXT NOT NULL,
  "inviteDigest" VARCHAR(64) NOT NULL,
  "phase" "TelegramPrivateChannelJoinPhase" NOT NULL,
  "claimToken" TEXT,
  "telegramChatId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramPrivateChannelJoinJournal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelegramPrivateChannelJoinJournal_claim_state_check"
    CHECK (("phase" = 'STARTED') = ("claimToken" IS NOT NULL)),
  CONSTRAINT "TelegramPrivateChannelJoinJournal_proof_state_check"
    CHECK (("phase" = 'CONFIRMED') = ("telegramChatId" IS NOT NULL))
);

CREATE UNIQUE INDEX "TelegramPrivateChannelJoin_identity_invite_key"
  ON "TelegramPrivateChannelJoinJournal"("telegramUserId", "inviteDigest");
CREATE UNIQUE INDEX "TelegramPrivateChannelJoin_scope_invite_key"
  ON "TelegramPrivateChannelJoinJournal"("workspaceId", "actorUserId", "inviteDigest");
