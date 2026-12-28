-- Task 9889: a client keeps its own Telegram photo when no linked CRM peer has one.
ALTER TABLE "TelegramAdvertiser" ADD COLUMN "telegramPhotoUrl" TEXT;
ALTER TABLE "TelegramAdvertiser" ADD COLUMN "telegramPhotoCheckedAt" TIMESTAMP(3);

-- The stored photo belongs to one username: another username starts from an empty photo and an immediate lookup.
CREATE FUNCTION reset_advertiser_telegram_photo() RETURNS trigger AS $$
BEGIN
  NEW."telegramPhotoUrl" := NULL;
  NEW."telegramPhotoCheckedAt" := NULL;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "TelegramAdvertiser_reset_telegram_photo"
BEFORE UPDATE OF "telegramUsername" ON "TelegramAdvertiser"
FOR EACH ROW
WHEN (
  lower(ltrim(coalesce(NEW."telegramUsername", ''), '@'))
  IS DISTINCT FROM lower(ltrim(coalesce(OLD."telegramUsername", ''), '@'))
)
EXECUTE FUNCTION reset_advertiser_telegram_photo();
