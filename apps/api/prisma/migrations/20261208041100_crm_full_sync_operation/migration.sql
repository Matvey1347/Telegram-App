ALTER TABLE "TelegramCrmScheduleSyncOperation"
 ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'SCHEDULES',
 ADD CONSTRAINT "TelegramCrmSyncOperation_mode_check" CHECK ("mode" IN ('SCHEDULES','FULL'));

ALTER TABLE "TelegramCrmScheduleSyncAccount"
 ADD COLUMN "initialPhase" TEXT,
 ADD COLUMN "initialActorMemberId" TEXT,
 ADD COLUMN "dialogCursor" TEXT,
 ADD COLUMN "nextDialogCursor" TEXT,
 ADD COLUMN "dialogPageExhausted" BOOLEAN NOT NULL DEFAULT FALSE,
 ADD COLUMN "olderHistoryBudget" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "scannedDialogs" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "importedPeers" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "importedConversations" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "importedMessages" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "historyFailures" INTEGER NOT NULL DEFAULT 0,
 ADD CONSTRAINT "TelegramCrmSyncAccount_phase_check" CHECK ("initialPhase" IS NULL OR "initialPhase" IN ('DIALOGS','HISTORY','COMPLETE'));

CREATE TABLE "TelegramCrmInitialSyncTarget" (
 "id" UUID NOT NULL, "accountStageId" UUID NOT NULL, "conversationId" TEXT NOT NULL,
 "telegramUserId" TEXT NOT NULL, "beforeMessageId" INTEGER,
 "status" "TelegramCrmScheduleSyncStatus" NOT NULL DEFAULT 'PENDING',
 "importedMessages" INTEGER NOT NULL DEFAULT 0, "errorCode" TEXT, "checkedAt" TIMESTAMP(3),
 CONSTRAINT "TelegramCrmInitialSyncTarget_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "TelegramCrmInitialSyncTarget_account_fkey" FOREIGN KEY ("accountStageId")
 REFERENCES "TelegramCrmScheduleSyncAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "TelegramCrmInitialSyncTarget_status_check" CHECK ("status" IN ('PENDING','SUCCESS','FAILED','CANCELLED','STALE'))
);
CREATE UNIQUE INDEX "TelegramCrmInitialSyncTarget_key" ON "TelegramCrmInitialSyncTarget" ("accountStageId","conversationId");
CREATE INDEX "TelegramCrmInitialSyncTarget_due_idx" ON "TelegramCrmInitialSyncTarget" ("accountStageId","status","conversationId");
