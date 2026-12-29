CREATE TABLE "TelegramAdPlacementCancellation" (
    "placementId" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "retryAfter" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramAdPlacementCancellation_pkey" PRIMARY KEY ("placementId")
);

ALTER TABLE "TelegramAdPlacementCancellation"
  ADD CONSTRAINT "TelegramAdPlacementCancellation_placementId_fkey"
  FOREIGN KEY ("placementId") REFERENCES "TelegramAdSalePlacement"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
