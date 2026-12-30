ALTER TABLE "TelegramAdvertiserChannel" ADD COLUMN "primaryLinkId" TEXT;
ALTER TABLE "TelegramAdvertiserLink" ADD COLUMN "verificationStatus" VARCHAR(16);
ALTER TABLE "TelegramAdvertiserChannel" ADD CONSTRAINT "TelegramAdvertiserChannel_primaryLinkId_fkey" FOREIGN KEY ("primaryLinkId") REFERENCES "TelegramAdvertiserLink"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "TelegramAdvertiserChannel_primaryLinkId_idx" ON "TelegramAdvertiserChannel"("primaryLinkId");
UPDATE "TelegramAdvertiserChannel" AS channel
SET "primaryLinkId" = first_link.id
FROM (
  SELECT DISTINCT ON (link."advertiserChannelId") link.id, link."advertiserChannelId"
  FROM "TelegramAdvertiserLink" AS link
  WHERE link."advertiserChannelId" IS NOT NULL AND link."archivedAt" IS NULL
  ORDER BY link."advertiserChannelId", link."createdAt", link.id
) AS first_link
WHERE channel.id = first_link."advertiserChannelId";
