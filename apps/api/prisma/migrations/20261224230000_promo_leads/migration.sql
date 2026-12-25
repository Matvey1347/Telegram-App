BEGIN;
SET LOCAL lock_timeout = '5s';

-- «Заливы» creatives, and the creative a placement's post was copied from.
ALTER TABLE "Promo" ADD COLUMN "isLeads" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Promo" ADD COLUMN "leadTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "TelegramAdSalePlacement" ADD COLUMN "promoId" TEXT;
-- Placements are in use: add the key NOT VALID here; the next migration validates it.
ALTER TABLE "TelegramAdSalePlacement" ADD CONSTRAINT "TelegramAdSalePlacement_promoId_fkey" FOREIGN KEY ("promoId") REFERENCES "Promo"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

COMMIT;
