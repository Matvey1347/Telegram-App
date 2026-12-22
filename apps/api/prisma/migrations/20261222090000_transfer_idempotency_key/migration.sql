ALTER TABLE "Transfer" ADD COLUMN "idempotencyKey" VARCHAR(128);

CREATE UNIQUE INDEX "Transfer_workspaceId_idempotencyKey_key"
    ON "Transfer"("workspaceId", "idempotencyKey");
