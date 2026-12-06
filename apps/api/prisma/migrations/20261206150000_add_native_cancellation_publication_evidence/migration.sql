CREATE TABLE "TelegramManagedPostNativeCancellationEvidence" (
  "postId" TEXT PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "claimOwner" TEXT NOT NULL,
  "nativeTelegramChatId" TEXT NOT NULL,
  "nativeTelegramUserId" TEXT NOT NULL,
  "nativeSourceId" TEXT NOT NULL,
  "bookedAt" TIMESTAMP(3) NOT NULL,
  "publishedMessageIds" TEXT[] NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramManagedPostNativeCancellationEvidence_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "TelegramManagedPost"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
