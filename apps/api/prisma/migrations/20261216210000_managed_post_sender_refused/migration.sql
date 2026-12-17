BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "TelegramManagedPostSendOperation"
  DROP CONSTRAINT "TelegramManagedPostSendOperation_status_check",
  ADD CONSTRAINT "TelegramManagedPostSendOperation_status_check"
    CHECK ("status" IN ('READY', 'STARTED', 'ACKED', 'REJECTED', 'UNKNOWN', 'BLOCKED', 'SENDER_REFUSED'));

COMMIT;
