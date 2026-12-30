ALTER TABLE "TelegramAdvertiserChannel" ADD COLUMN "primaryLinkId" TEXT;
ALTER TABLE "TelegramAdvertiserChannel" ADD CONSTRAINT "TelegramAdvertiserChannel_primaryLinkId_fkey" FOREIGN KEY ("primaryLinkId") REFERENCES "TelegramAdvertiserLink"("id") ON DELETE SET NULL ON UPDATE CASCADE;
