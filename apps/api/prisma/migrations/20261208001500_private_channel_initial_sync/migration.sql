ALTER TABLE "TelegramPrivateChannelImportOperation" ADD COLUMN "requestedInitialSync" BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN "initialSync" JSONB, ADD COLUMN "initialSyncResult" TEXT, ADD COLUMN "stageAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "TelegramPrivateChannelImportOperation"
  DROP CONSTRAINT "TelegramPrivateChannelImport_ciphertext_state_check",
  ADD CONSTRAINT "TelegramPrivateChannelImport_ciphertext_state_check" CHECK (num_nonnulls("inviteEncrypted", "inviteIv", "inviteAuthTag") = CASE WHEN "status" IN ('PENDING','RUNNING','AWAITING_APPROVAL','CHECK_REQUIRED') AND "initialSync" IS NULL THEN 3 ELSE 0 END),
  ADD CONSTRAINT "TelegramPrivateChannelImport_initial_sync_state_check" CHECK (
    ("initialSync" IS NULL OR ("requestedInitialSync" AND "channelId" IS NOT NULL AND "status" IN ('PENDING','RUNNING') AND "initialSyncResult" IS NULL AND jsonb_typeof("initialSync")='object'))
    AND ("initialSyncResult" IS NULL OR ("requestedInitialSync" AND "channelId" IS NOT NULL AND "initialSync" IS NULL AND "status" IN ('SUCCESS','CANCELLED') AND "initialSyncResult" IN ('SUCCESS','FAILED','CANCELLED')))
    AND "stageAttempts" >= 0
  );
