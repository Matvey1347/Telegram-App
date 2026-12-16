-- Client promos are not tied to one of our channels: the channel becomes optional.
-- Existing rows keep their channel; the foreign key and cascade stay as they were.
ALTER TABLE "Promo" ALTER COLUMN "telegramChannelId" DROP NOT NULL;
