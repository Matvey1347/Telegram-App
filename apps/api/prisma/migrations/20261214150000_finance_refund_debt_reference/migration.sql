ALTER TABLE "FinanceTransaction"
  ADD COLUMN "refundDebtId" TEXT,
  ADD COLUMN "refundShare" DECIMAL(65,30);
