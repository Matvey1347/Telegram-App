ALTER TABLE "MutualPromotionWorkItem" ADD COLUMN "leaseOwner" TEXT;

ALTER TABLE "TelegramManagedPostScheduleAdmission"
  ADD COLUMN "nativeTelegramChatId" TEXT,
  ADD COLUMN "nativeTelegramUserId" TEXT,
  ADD COLUMN "nativeBookedAt" TIMESTAMP(3);

CREATE TABLE "MutualPromotionActivationReceipt" (
  "id" UUID NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "clientCommandId" UUID NOT NULL,
  "folderId" TEXT NOT NULL,
  "folderTitle" TEXT NOT NULL,
  "total" INTEGER NOT NULL,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MutualPromotionActivationReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MutualPromotionActivationReceipt_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MutualPromotionActivationReceipt_scope_command_key"
  ON "MutualPromotionActivationReceipt"("workspaceId", "actorUserId", "clientCommandId");
CREATE UNIQUE INDEX "MutualPromotionActivationReceipt_scope_folder_key"
  ON "MutualPromotionActivationReceipt"("workspaceId", "folderId");
CREATE INDEX "MutualPromotionActivationReceipt_scope_history_idx"
  ON "MutualPromotionActivationReceipt"("workspaceId", "actorUserId", "acceptedAt", "id");

CREATE TABLE "MutualPromotionNativePreparation" (
  "folderPostId" TEXT NOT NULL,
  "dueAt" TIMESTAMP(3),
  "leaseOwner" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "confirmation" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "MutualPromotionNativePreparation_pkey" PRIMARY KEY ("folderPostId"),
  CONSTRAINT "MutualPromotionNativePreparation_folderPostId_fkey"
    FOREIGN KEY ("folderPostId") REFERENCES "MutualPromotionFolderPost"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MutualPromotionNativePreparation_due_idx"
  ON "MutualPromotionNativePreparation"("dueAt", "folderPostId");
