-- Dedup ledger for the owner report about posts that did not go out in time.
CREATE TABLE "TelegramManagedPostOverdueAlert" (
    "postId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reasonKey" TEXT NOT NULL,
    "notifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramManagedPostOverdueAlert_pkey" PRIMARY KEY ("postId")
);

CREATE INDEX "TelegramManagedPostOverdueAlert_workspaceId_idx" ON "TelegramManagedPostOverdueAlert"("workspaceId");

ALTER TABLE "TelegramManagedPostOverdueAlert" ADD CONSTRAINT "TelegramManagedPostOverdueAlert_postId_fkey" FOREIGN KEY ("postId") REFERENCES "TelegramManagedPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
