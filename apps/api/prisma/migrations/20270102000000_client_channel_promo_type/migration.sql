-- The type of leads creatives a client's channel takes; empty means any.
ALTER TABLE "TelegramAdvertiserChannel" ADD COLUMN "promoTypeId" TEXT;
CREATE INDEX "TelegramAdvertiserChannel_promoTypeId_idx" ON "TelegramAdvertiserChannel"("promoTypeId");
ALTER TABLE "TelegramAdvertiserChannel" ADD CONSTRAINT "TelegramAdvertiserChannel_promoTypeId_fkey" FOREIGN KEY ("promoTypeId") REFERENCES "PromoLeadType"("id") ON DELETE SET NULL ON UPDATE CASCADE;
