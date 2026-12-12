-- Durable user-triggered server jobs (docs/architecture/SERVER_JOBS.md).
CREATE TABLE "WorkspaceJob" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "kind" VARCHAR(60) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
    "idempotencyKey" VARCHAR(64) NOT NULL,
    "payloadHash" VARCHAR(64) NOT NULL,
    "subjectType" VARCHAR(40),
    "subjectId" TEXT,
    "subjectTitle" VARCHAR(200),
    "payload" JSONB,
    "phase" VARCHAR(40) NOT NULL,
    "progressCompleted" INTEGER NOT NULL DEFAULT 0,
    "progressTotal" INTEGER NOT NULL,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "failures" JSONB NOT NULL DEFAULT '[]',
    "errorCode" VARCHAR(100),
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "deadlineAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "cancelRequestedAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    CONSTRAINT "WorkspaceJob_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WorkspaceJob_status_check" CHECK (
        "status" IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED')
    ),
    CONSTRAINT "WorkspaceJob_workspaceId_fkey" FOREIGN KEY ("workspaceId")
        REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "WorkspaceJob_workspaceId_idempotencyKey_key"
    ON "WorkspaceJob"("workspaceId", "idempotencyKey");
CREATE INDEX "WorkspaceJob_actor_unacknowledged_idx"
    ON "WorkspaceJob"("workspaceId", "actorUserId", "acknowledgedAt", "createdAt");
CREATE INDEX "WorkspaceJob_expiresAt_idx" ON "WorkspaceJob"("expiresAt");

-- Partial indexes: Prisma cannot express a WHERE clause.
-- Startup recovery and deadline-ordered selection read only unfinished jobs.
CREATE INDEX "WorkspaceJob_unfinished_idx"
    ON "WorkspaceJob"("deadlineAt", "nextAttemptAt", "createdAt")
    WHERE "status" IN ('QUEUED', 'RUNNING');
-- One active job per subject; a second request is answered with the first job.
CREATE UNIQUE INDEX "WorkspaceJob_active_subject_key"
    ON "WorkspaceJob"("workspaceId", "subjectType", "subjectId")
    WHERE "status" IN ('QUEUED', 'RUNNING') AND "subjectId" IS NOT NULL;
