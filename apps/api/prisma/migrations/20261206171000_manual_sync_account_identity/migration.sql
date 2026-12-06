-- Freeze the selected Telegram account's identity. Existing receipts without
-- independent evidence remain NULL and fail closed in the durable worker.
ALTER TABLE "TelegramManualSyncOperation"
  ADD COLUMN "requestedAccountTelegramUserId" TEXT;
