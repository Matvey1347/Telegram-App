CREATE TABLE "DashboardTheoryTest" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "startedOn" DATE NOT NULL,
  "endedOn" DATE,
  "outcome" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DashboardTheoryTest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DashboardTheoryTest_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DashboardTheoryTest_completion_check" CHECK (
    ("endedOn" IS NULL AND "outcome" IS NULL) OR
    ("endedOn" IS NOT NULL AND "outcome" IS NOT NULL AND "endedOn" >= "startedOn" AND "outcome" IN ('SUCCESS', 'FAILURE'))
  )
);
CREATE INDEX "DashboardTheoryTest_workspaceId_endedOn_startedOn_idx" ON "DashboardTheoryTest" ("workspaceId", "endedOn", "startedOn");
