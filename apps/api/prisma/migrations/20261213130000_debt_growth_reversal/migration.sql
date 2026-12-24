ALTER TABLE "FinanceDebtGrowth"
  ALTER COLUMN "transactionId" DROP NOT NULL,
  ADD COLUMN "reversedDebtVersion" INTEGER;
ALTER TABLE "FinanceDebtGrowth" ADD CONSTRAINT "FinanceDebtGrowth_live_or_reversed_check"
  CHECK (("transactionId" IS NOT NULL AND "reversedDebtVersion" IS NULL)
    OR ("transactionId" IS NULL AND "debtVersion" IS NOT NULL
      AND "reversedDebtVersion" IS NOT NULL AND "reversedDebtVersion" > "debtVersion"));
CREATE UNIQUE INDEX "FinanceDebtGrowth_debtId_reversedDebtVersion_key"
  ON "FinanceDebtGrowth"("debtId", "reversedDebtVersion");
