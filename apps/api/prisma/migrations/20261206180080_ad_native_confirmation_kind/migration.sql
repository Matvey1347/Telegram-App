-- 180070 is an unreleased local checkpoint, never a deployed intermediate writer.
CREATE TYPE "TelegramAdSaleNativePublicationNotificationKind" AS ENUM ('SCHEDULED','PUBLISHED');
ALTER TABLE "TelegramAdSaleNativePublicationNotification"
  ADD COLUMN kind "TelegramAdSaleNativePublicationNotificationKind" NOT NULL DEFAULT 'PUBLISHED',
  DROP CONSTRAINT "AdNativePublicationNotification_pkey",
  ADD CONSTRAINT "AdNativePublicationNotification_pkey" PRIMARY KEY ("telegramAdSaleId","workspaceId",kind);
DROP INDEX "AdNativePublicationNotification_due_idx";
CREATE INDEX "AdNativePublicationNotification_due_idx"
  ON "TelegramAdSaleNativePublicationNotification" ("dueAt","telegramAdSaleId","workspaceId",kind) WHERE phase='PENDING';
CREATE INDEX "AdPlacementDraftSchedule_sale_scope_idx"
  ON "TelegramAdSalePlacementDraftScheduleOperation" ("workspaceId","telegramAdSaleId","telegramAdSalePlacementId");
