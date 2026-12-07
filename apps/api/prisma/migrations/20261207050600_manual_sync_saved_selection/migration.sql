ALTER TABLE "TelegramManualSyncOperation"
    ADD COLUMN "saveSelection" BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN "requestedPostLimit" INTEGER,
    ADD CONSTRAINT "TelegramManualSyncOperation_selection_check" CHECK (
      (NOT "saveSelection" AND "requestedPostLimit" IS NULL) OR
      ("saveSelection" AND scope = 'CHANNEL' AND
        ("requestedPostLimit" IS NULL OR "requestedPostLimit" BETWEEN 1 AND 10000))
    );
