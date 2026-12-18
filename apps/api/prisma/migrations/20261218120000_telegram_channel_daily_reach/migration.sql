CREATE TABLE "TelegramChannelDailyReach" (
    "id" TEXT NOT NULL,
    "telegramChannelId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "postsCount" INTEGER NOT NULL DEFAULT 0,
    "posts24h" INTEGER NOT NULL DEFAULT 0,
    "views24h" INTEGER NOT NULL DEFAULT 0,
    "posts48h" INTEGER NOT NULL DEFAULT 0,
    "views48h" INTEGER NOT NULL DEFAULT 0,
    "posts72h" INTEGER NOT NULL DEFAULT 0,
    "views72h" INTEGER NOT NULL DEFAULT 0,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramChannelDailyReach_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TelegramChannelDailyReach_telegramChannelId_date_key" ON "TelegramChannelDailyReach"("telegramChannelId", "date");

ALTER TABLE "TelegramChannelDailyReach" ADD CONSTRAINT "TelegramChannelDailyReach_telegramChannelId_fkey" FOREIGN KEY ("telegramChannelId") REFERENCES "TelegramChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
