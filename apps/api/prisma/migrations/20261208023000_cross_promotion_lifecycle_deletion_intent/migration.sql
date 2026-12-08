CREATE TABLE "CrossPromotionLifecycleDeletion" (
    "workspaceId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "target" JSONB NOT NULL,
    "admittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrossPromotionLifecycleDeletion_pkey" PRIMARY KEY ("workspaceId", "planId", "postId"),
    CONSTRAINT "CrossPromotionLifecycleDeletion_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
