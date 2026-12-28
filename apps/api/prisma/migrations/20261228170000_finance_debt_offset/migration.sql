-- A debt can be settled by offsetting it against an opposite debt, without cash.
ALTER TABLE "FinanceDebtSettlementReceipt"
    ALTER COLUMN "transactionId" DROP NOT NULL,
    ADD COLUMN "counterDebtId" TEXT,
    ADD CONSTRAINT "FinanceDebtSettlementReceipt_source_check" CHECK (
        ("transactionId" IS NOT NULL AND "counterDebtId" IS NULL)
        OR ("transactionId" IS NULL AND "counterDebtId" IS NOT NULL
            AND "counterDebtId" <> "debtId" AND "amount" <= "balanceBefore")
    ),
    ADD CONSTRAINT "FinanceDebtSettlementReceipt_profileId_counterDebtId_fkey"
        FOREIGN KEY ("profileId", "counterDebtId")
        REFERENCES "FinanceDebt"("profileId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE INDEX "FinanceDebtSettlementReceipt_profileId_counterDebtId_idx"
    ON "FinanceDebtSettlementReceipt"("profileId", "counterDebtId");
