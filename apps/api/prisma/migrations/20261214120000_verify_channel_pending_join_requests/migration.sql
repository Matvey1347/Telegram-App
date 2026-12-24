ALTER TABLE "TelegramChannel"
  ADD COLUMN "pendingJoinRequestsVerified" BOOLEAN NOT NULL DEFAULT false;
