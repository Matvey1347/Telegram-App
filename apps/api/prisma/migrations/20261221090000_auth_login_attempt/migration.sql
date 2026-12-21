-- Shared login attempt counters with TTL (R371, SECURITY-03).
CREATE TABLE "AuthLoginAttempt" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AuthLoginAttempt_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "AuthLoginAttempt_resetAt_idx" ON "AuthLoginAttempt"("resetAt");
