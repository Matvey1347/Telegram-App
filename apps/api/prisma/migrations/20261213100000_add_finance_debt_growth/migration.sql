-- Additive and inert: no code writes these rows until the growth lifecycle ships.
CREATE TABLE "FinanceDebtGrowth" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "debtId" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FinanceDebtGrowth_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FinanceDebtGrowth_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "FinanceDebtGrowth_profileId_fkey" FOREIGN KEY ("profileId")
        REFERENCES "FinanceProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FinanceDebtGrowth_profileId_debtId_fkey" FOREIGN KEY ("profileId", "debtId")
        REFERENCES "FinanceDebt"("profileId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "FinanceDebtGrowth_profileId_transactionId_fkey" FOREIGN KEY ("profileId", "transactionId")
        REFERENCES "FinanceTransaction"("profileId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "FinanceDebtGrowth_debtId_transactionId_key" ON "FinanceDebtGrowth"("debtId", "transactionId");
CREATE INDEX "FinanceDebtGrowth_profileId_transactionId_idx" ON "FinanceDebtGrowth"("profileId", "transactionId");
CREATE INDEX "FinanceDebtGrowth_profileId_debtId_idx" ON "FinanceDebtGrowth"("profileId", "debtId");
