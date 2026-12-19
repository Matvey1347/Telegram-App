CREATE TABLE "DashboardBotRequestDay" (
    "workspaceId" TEXT NOT NULL,
    "day" VARCHAR(10) NOT NULL,
    "totalRequests" INTEGER NOT NULL,
    "botRequests" INTEGER NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DashboardBotRequestDay_pkey" PRIMARY KEY ("workspaceId","day")
);

ALTER TABLE "DashboardBotRequestDay" ADD CONSTRAINT "DashboardBotRequestDay_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
