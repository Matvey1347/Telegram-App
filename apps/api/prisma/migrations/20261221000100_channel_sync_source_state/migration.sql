CREATE TABLE "TelegramChannelSyncSourceState" (
  "channelId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "lastAttemptAt" TIMESTAMP(3) NOT NULL,
  "lastSuccessAt" TIMESTAMP(3),
  "lastErrorCode" TEXT,
  CONSTRAINT "TelegramChannelSyncSourceState_pkey" PRIMARY KEY ("channelId", "source"),
  CONSTRAINT "TelegramChannelSyncSourceState_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "TelegramChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
