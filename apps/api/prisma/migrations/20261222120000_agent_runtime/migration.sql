-- CreateTable
CREATE TABLE "AgentState" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "agentKey" VARCHAR(64) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "nextRunAt" TIMESTAMP(3),
    "leaseOwner" VARCHAR(64),
    "leaseExpiresAt" TIMESTAMP(3),
    "updatedByUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentRun" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "agentKey" VARCHAR(64) NOT NULL,
    "subjectKey" VARCHAR(64) NOT NULL DEFAULT '',
    "trigger" VARCHAR(16) NOT NULL,
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(16) NOT NULL,
    "errorCode" VARCHAR(120),
    "title" VARCHAR(200) NOT NULL DEFAULT '',
    "report" JSONB,
    "cost" DECIMAL(24,12) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "reportedAt" TIMESTAMP(3),

    CONSTRAINT "AgentRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentChange" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "agentKey" VARCHAR(64) NOT NULL,
    "subjectKey" VARCHAR(64) NOT NULL DEFAULT '',
    "kind" VARCHAR(40) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "reason" VARCHAR(2000) NOT NULL,
    "evidence" JSONB,
    "before" JSONB,
    "after" JSONB,
    "status" VARCHAR(16) NOT NULL,
    "outcome" VARCHAR(1000),
    "settingsVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "revertedByUserId" TEXT,

    CONSTRAINT "AgentChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentState_nextRunAt_idx" ON "AgentState"("nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentState_workspaceId_agentKey_key" ON "AgentState"("workspaceId", "agentKey");

-- CreateIndex
CREATE INDEX "AgentRun_workspaceId_agentKey_createdAt_idx" ON "AgentRun"("workspaceId", "agentKey", "createdAt");

-- CreateIndex
CREATE INDEX "AgentRun_workspaceId_agentKey_subjectKey_createdAt_idx" ON "AgentRun"("workspaceId", "agentKey", "subjectKey", "createdAt");

-- CreateIndex
CREATE INDEX "AgentChange_workspaceId_agentKey_subjectKey_createdAt_idx" ON "AgentChange"("workspaceId", "agentKey", "subjectKey", "createdAt");

-- CreateIndex
CREATE INDEX "AgentChange_runId_idx" ON "AgentChange"("runId");

-- AddForeignKey
ALTER TABLE "AgentState" ADD CONSTRAINT "AgentState_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentChange" ADD CONSTRAINT "AgentChange_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentChange" ADD CONSTRAINT "AgentChange_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

