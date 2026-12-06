-- A pre-send Telegram checkpoint is positive lineage input. Old receipts
-- remain readable without claiming recoverability from absent history.
ALTER TABLE "TelegramAdSalePlacementDraftScheduleOperation"
  ADD COLUMN "nativeUpdatesCheckpoint" JSONB;
ALTER TABLE "TelegramAdSalePlacementDraftScheduleOperation"
  ADD CONSTRAINT "AdPlacementDraftSchedule_native_checkpoint_check"
    CHECK ("nativeUpdatesCheckpoint" IS NULL OR
      ("nativeDispatchStartedAt" IS NOT NULL AND
       jsonb_typeof("nativeUpdatesCheckpoint") = 'object'));
