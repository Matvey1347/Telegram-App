-- The group the owner chose for agent reports; empty keeps the previous delivery.
ALTER TABLE "Workspace" ADD COLUMN "agentReportChatId" TEXT;
-- Set while the last message to that group failed.
ALTER TABLE "Workspace" ADD COLUMN "agentReportChatFailedAt" TIMESTAMP(3);
