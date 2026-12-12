-- Reserve/confirm ledger for the owner report about posts that did not go out
-- in time. The primary key on postId is the unique claim.
CREATE TABLE "TelegramManagedPostOverdueAlert" (
    "postId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reasonKey" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "retryAt" TIMESTAMP(3),

    CONSTRAINT "TelegramManagedPostOverdueAlert_pkey" PRIMARY KEY ("postId")
);

CREATE INDEX "TelegramManagedPostOverdueAlert_workspaceId_idx" ON "TelegramManagedPostOverdueAlert"("workspaceId");
CREATE INDEX "TelegramManagedPostOverdueAlert_retryAt_idx" ON "TelegramManagedPostOverdueAlert"("retryAt");

ALTER TABLE "TelegramManagedPostOverdueAlert" ADD CONSTRAINT "TelegramManagedPostOverdueAlert_postId_fkey" FOREIGN KEY ("postId") REFERENCES "TelegramManagedPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
