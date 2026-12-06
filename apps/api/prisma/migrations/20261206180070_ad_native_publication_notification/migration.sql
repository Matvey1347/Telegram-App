CREATE TYPE "TelegramAdSaleNativePublicationNotificationPhase" AS ENUM ('PENDING','STARTED','SENT','SKIPPED','UNKNOWN');
CREATE TABLE "TelegramAdSaleNativePublicationNotification" (
  "telegramAdSaleId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  phase "TelegramAdSaleNativePublicationNotificationPhase" NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 2),
  "dueAt" TIMESTAMP(3),
  "attemptId" UUID,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  outcome VARCHAR(24),
  "dispatchChatId" TEXT,
  "dispatchPayloadHash" VARCHAR(64),
  "remoteMessageId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdNativePublicationNotification_pkey" PRIMARY KEY ("telegramAdSaleId","workspaceId"),
  CONSTRAINT "AdNativePublicationNotification_sale_fkey" FOREIGN KEY ("telegramAdSaleId","workspaceId") REFERENCES "TelegramAdSale"(id,"workspaceId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AdNativePublicationNotification_evidence_check" CHECK (
    ("dispatchChatId" IS NULL) = ("dispatchPayloadHash" IS NULL)
    AND ("dispatchPayloadHash" IS NULL OR "dispatchPayloadHash" ~ '^[0-9a-f]{64}$')
    AND ((phase='SENT') = ("remoteMessageId" IS NOT NULL))
    AND ("remoteMessageId" IS NULL OR ("remoteMessageId" ~ '^[1-9][0-9]*$' AND "dispatchChatId" IS NOT NULL))
    AND (phase<>'PENDING' OR "dispatchChatId" IS NULL)
  ),
  CONSTRAINT "AdNativePublicationNotification_state_check" CHECK (
    (phase='PENDING' AND attempts<2 AND "dueAt" IS NOT NULL AND "attemptId" IS NULL AND "startedAt" IS NULL AND "completedAt" IS NULL AND outcome IS NULL)
    OR (phase='STARTED' AND "dueAt" IS NULL AND "attemptId" IS NOT NULL AND "startedAt" IS NOT NULL AND "completedAt" IS NULL AND outcome IS NULL)
    OR (phase='SENT' AND "dueAt" IS NULL AND "attemptId" IS NOT NULL AND "startedAt" IS NOT NULL AND "completedAt" IS NOT NULL AND outcome='SENT')
    OR (phase='UNKNOWN' AND "dueAt" IS NULL AND "attemptId" IS NOT NULL AND "startedAt" IS NOT NULL AND "completedAt" IS NOT NULL AND outcome='UNCERTAIN')
    OR (phase='SKIPPED' AND "dueAt" IS NULL AND "completedAt" IS NOT NULL AND outcome IN ('DISABLED','NOT_CONNECTED','NOT_CONFIGURED','INELIGIBLE','PRECHECK_FAILED'))
  )
);
CREATE INDEX "AdNativePublicationNotification_due_idx"
  ON "TelegramAdSaleNativePublicationNotification" ("dueAt","telegramAdSaleId","workspaceId") WHERE phase='PENDING';
