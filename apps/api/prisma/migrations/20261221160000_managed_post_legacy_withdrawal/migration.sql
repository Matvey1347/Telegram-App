CREATE TABLE "TelegramManagedPostLegacyWithdrawal" (
    "postId" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,

    CONSTRAINT "TelegramManagedPostLegacyWithdrawal_pkey" PRIMARY KEY ("postId"),
    CONSTRAINT "TelegramManagedPostLegacyWithdrawal_postId_fkey"
      FOREIGN KEY ("postId") REFERENCES "TelegramManagedPost"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
