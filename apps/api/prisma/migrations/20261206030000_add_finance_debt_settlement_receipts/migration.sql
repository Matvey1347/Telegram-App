-- New commands only. Historical settlements cannot be reconstructed reliably.
CREATE UNIQUE INDEX "FinanceDebt_profileId_id_key" ON "FinanceDebt"("profileId", "id");
CREATE UNIQUE INDEX "FinanceTransaction_profileId_id_key" ON "FinanceTransaction"("profileId", "id");

CREATE TABLE "FinanceDebtSettlementReceipt" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "debtId" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "clientCommandId" VARCHAR(160) NOT NULL,
    "requestFingerprint" VARCHAR(64) NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "balanceBefore" DECIMAL(65,30) NOT NULL,
    "balanceAfter" DECIMAL(65,30) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FinanceDebtSettlementReceipt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FinanceDebtSettlementReceipt_amount_check" CHECK (
        "amount" > 0 AND "balanceBefore" > 0
        AND "balanceAfter" = GREATEST("balanceBefore" - "amount", 0)
    ),
    CONSTRAINT "FinanceDebtSettlementReceipt_profileId_fkey" FOREIGN KEY ("profileId")
        REFERENCES "FinanceProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FinanceDebtSettlementReceipt_profileId_debtId_fkey" FOREIGN KEY ("profileId", "debtId")
        REFERENCES "FinanceDebt"("profileId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "FinanceDebtSettlementReceipt_profileId_transactionId_fkey" FOREIGN KEY ("profileId", "transactionId")
        REFERENCES "FinanceTransaction"("profileId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "FinanceDebtSettlementReceipt_profileId_clientCommandId_key"
    ON "FinanceDebtSettlementReceipt"("profileId", "clientCommandId");
CREATE UNIQUE INDEX "FinanceDebtSettlementReceipt_profileId_transactionId_key"
    ON "FinanceDebtSettlementReceipt"("profileId", "transactionId");
CREATE INDEX "FinanceDebtSettlementReceipt_profileId_debtId_idx"
    ON "FinanceDebtSettlementReceipt"("profileId", "debtId");
