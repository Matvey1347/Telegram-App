-- One immutable observation per job, publication and channel. A job's normal
-- retention deletes its observations too; this table creates no worker.
CREATE TABLE "CrossPromotionEditObservation" (
  "jobId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "publicationId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "intent" VARCHAR(200) NOT NULL,
  "status" VARCHAR(16) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CrossPromotionEditObservation_pkey" PRIMARY KEY ("jobId", "publicationId", "channelId"),
  CONSTRAINT "CrossPromotionEditObservation_status_check" CHECK ("status" IN ('STARTED', 'ACKED')),
  CONSTRAINT "CrossPromotionEditObservation_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "WorkspaceJob"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
