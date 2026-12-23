ALTER TABLE "AiProviderConnection"
  ADD COLUMN "useForText" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "useForImages" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "fallbackToApi" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "limitedUntil" TIMESTAMP(3),
  ADD COLUMN "accountKey" VARCHAR(64);

CREATE TABLE "AiSubscriptionLease" (
  "account" VARCHAR(64) NOT NULL,
  "token" VARCHAR(36) NOT NULL,
  "until" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiSubscriptionLease_pkey" PRIMARY KEY ("account")
);
