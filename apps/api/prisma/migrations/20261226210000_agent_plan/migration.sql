-- CreateTable
CREATE TABLE "AgentPlanItem" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "agentKey" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "evidence" JSONB,
    "command" JSONB,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PROPOSED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedByUserId" TEXT,

    CONSTRAINT "AgentPlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentPlanItem_workspaceId_agentKey_status_createdAt_idx" ON "AgentPlanItem"("workspaceId", "agentKey", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "AgentPlanItem" ADD CONSTRAINT "AgentPlanItem_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
