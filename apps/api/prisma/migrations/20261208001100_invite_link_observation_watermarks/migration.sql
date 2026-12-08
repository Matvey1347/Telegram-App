ALTER TABLE "TelegramChannel" ADD COLUMN "lastInviteLinksObservedAt" TIMESTAMP(3);
ALTER TABLE "TelegramInviteLink" ADD COLUMN "remoteObservedAt" TIMESTAMP(3);
