-- Legacy writers and restored backups may leave this unset during rolling deploys.
ALTER TABLE "FinanceDebtSettlementReceipt" ADD COLUMN "debtVersion" INTEGER;
CREATE UNIQUE INDEX "FinanceDebtSettlementReceipt_debtId_debtVersion_key"
  ON "FinanceDebtSettlementReceipt"("debtId", "debtVersion");
