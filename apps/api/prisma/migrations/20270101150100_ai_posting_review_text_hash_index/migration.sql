CREATE INDEX CONCURRENTLY "AiOperation_posting_review_hash_idx" ON "AiOperation"("workspaceId", "aiPostingChannelId", "reviewTextHash", "createdAt");
