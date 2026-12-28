CREATE INDEX CONCURRENTLY "FinanceDebtSettlementReceipt_profileId_counterDebtId_idx"
  ON "FinanceDebtSettlementReceipt"("profileId", "counterDebtId");
