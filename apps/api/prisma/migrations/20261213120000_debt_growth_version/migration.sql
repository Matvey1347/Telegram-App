ALTER TABLE "FinanceDebtGrowth" ADD COLUMN "debtVersion" INTEGER;
CREATE UNIQUE INDEX "FinanceDebtGrowth_debtId_debtVersion_key"
  ON "FinanceDebtGrowth"("debtId", "debtVersion");
