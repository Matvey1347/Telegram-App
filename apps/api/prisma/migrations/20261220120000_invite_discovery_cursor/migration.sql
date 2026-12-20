-- Durable cursor of the daily invite-link discovery pass (batches continue after restarts).
ALTER TABLE "TelegramChannel" ADD COLUMN "inviteDiscoveryCheckedAt" TIMESTAMP(3);
