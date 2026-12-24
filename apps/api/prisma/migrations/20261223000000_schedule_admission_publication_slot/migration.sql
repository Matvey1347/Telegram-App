-- #365: a pending admission remembers the slot its manual request asked for.
ALTER TABLE "TelegramManagedPostScheduleAdmission" ADD COLUMN "publicationSlotId" TEXT;
