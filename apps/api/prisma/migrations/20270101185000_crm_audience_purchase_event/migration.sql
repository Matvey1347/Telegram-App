CREATE TABLE "TelegramCrmAudiencePurchaseEvent" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "advertiserId" TEXT NOT NULL,
  "tagId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramCrmAudiencePurchaseEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TelegramCrmAudiencePurchaseEvent_availableAt_createdAt_id_idx"
  ON "TelegramCrmAudiencePurchaseEvent"("availableAt", "createdAt", "id");

ALTER TABLE "TelegramCrmConversationTagAssignment" ADD COLUMN "assignedByUserId" TEXT;
ALTER TABLE "TelegramCrmConversationTagAssignment"
  ADD CONSTRAINT "TelegramCrmConversationTagAssignment_assignedByUserId_fkey"
  FOREIGN KEY ("assignedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
