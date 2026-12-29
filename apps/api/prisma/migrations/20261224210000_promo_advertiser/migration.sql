-- A client promo may name the CRM client it is made for. Optional, so no backfill.
ALTER TABLE "Promo" ADD COLUMN "advertiserId" TEXT;

-- NOT VALID keeps the lock short; the column is empty, so validation is instant.
ALTER TABLE "Promo"
  ADD CONSTRAINT "Promo_advertiserId_fkey"
  FOREIGN KEY ("advertiserId") REFERENCES "TelegramAdvertiser"("id")
  ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

ALTER TABLE "Promo" VALIDATE CONSTRAINT "Promo_advertiserId_fkey";
