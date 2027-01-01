ALTER TABLE "AiOperation" ADD COLUMN "reviewTextHash" VARCHAR(64);
CREATE INDEX "AiOperation_posting_review_hash_idx" ON "AiOperation"("workspaceId", "aiPostingChannelId", "reviewTextHash", "createdAt");
