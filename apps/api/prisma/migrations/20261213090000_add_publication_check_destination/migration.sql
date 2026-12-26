-- Route of the daily publication check: notification group (default),
-- personal chat with the system bot, or switched off.
ALTER TABLE "Workspace"
  ADD COLUMN "publicationCheckDestination" "PublicationConfirmationDestination" NOT NULL DEFAULT 'TELEGRAM_GROUP';
