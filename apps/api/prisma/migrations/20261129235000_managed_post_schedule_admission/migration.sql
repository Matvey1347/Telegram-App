CREATE TABLE "TelegramManagedPostScheduleAdmission" (
    "postId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelegramManagedPostScheduleAdmission_pkey" PRIMARY KEY ("postId")
);

CREATE UNIQUE INDEX "TelegramManagedPostScheduleAdmission_identity_key"
ON "TelegramManagedPostScheduleAdmission"("workspaceId", "channelId", "scheduledAt", "payloadHash");

ALTER TABLE "TelegramManagedPostScheduleAdmission"
ADD CONSTRAINT "TelegramManagedPostScheduleAdmission_postId_fkey"
FOREIGN KEY ("postId") REFERENCES "TelegramManagedPost"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
