-- The MTProto account whose scheduled queue can hold the admitted post.
ALTER TABLE "TelegramManagedPostScheduleAdmission" ADD COLUMN "sourceId" TEXT;
