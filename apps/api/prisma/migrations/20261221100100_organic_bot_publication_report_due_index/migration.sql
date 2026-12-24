-- Build outside the column migration so publication writes can continue.
CREATE INDEX CONCURRENTLY "TelegramManagedPost_organicBotReportDue_idx"
ON "TelegramManagedPost" ("organicBotPublicationReportDueAt")
WHERE "organicBotPublicationReportDueAt" IS NOT NULL;
