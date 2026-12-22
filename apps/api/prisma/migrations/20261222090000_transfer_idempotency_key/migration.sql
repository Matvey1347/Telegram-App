ALTER TABLE "Transfer" ADD COLUMN "idempotencyKey" VARCHAR(128),
    ADD COLUMN "idempotencyHash" VARCHAR(64);

CREATE UNIQUE INDEX "Transfer_workspaceId_idempotencyKey_key"
    ON "Transfer"("workspaceId", "idempotencyKey");
