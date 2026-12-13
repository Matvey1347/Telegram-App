ALTER TABLE "TelegramChannel"
  ALTER COLUMN "pendingJoinRequestsCount" DROP DEFAULT,
  ALTER COLUMN "pendingJoinRequestsCount" DROP NOT NULL;

-- Legacy zeroes include unobserved values. A successful Telegram read records a verified zero.
UPDATE "TelegramChannel"
SET "pendingJoinRequestsCount" = NULL
WHERE "pendingJoinRequestsCount" = 0;
