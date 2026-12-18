BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE "AgentAutonomy" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "agentKey" VARCHAR(64) NOT NULL,
    "level" VARCHAR(2) NOT NULL DEFAULT 'L0',
    "updatedByUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgentAutonomy_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AgentAutonomy_level_check" CHECK ("level" IN ('L0', 'L1', 'L2', 'L3'))
);

CREATE TABLE "AgentDecision" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "agentKey" VARCHAR(64) NOT NULL,
    "tool" VARCHAR(100) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "input" JSONB,
    "autonomyLevel" VARCHAR(2) NOT NULL,
    "action" VARCHAR(24) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "cost" DECIMAL(24,12) NOT NULL DEFAULT 0,
    "aiOperationId" VARCHAR(100),
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentDecision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentAutonomy_workspaceId_agentKey_key" ON "AgentAutonomy"("workspaceId", "agentKey");
CREATE INDEX "AgentDecision_workspaceId_createdAt_id_idx" ON "AgentDecision"("workspaceId", "createdAt", "id");
CREATE INDEX "AgentDecision_workspaceId_agentKey_createdAt_idx" ON "AgentDecision"("workspaceId", "agentKey", "createdAt");

ALTER TABLE "AgentAutonomy" ADD CONSTRAINT "AgentAutonomy_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentDecision" ADD CONSTRAINT "AgentDecision_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
