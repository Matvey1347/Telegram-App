CREATE INDEX CONCURRENTLY IF NOT EXISTS "AiOperation_workspaceId_businessObjectId_category_idx"
  ON "AiOperation"("workspaceId", "businessObjectId", "category");
