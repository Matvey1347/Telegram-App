ALTER TABLE "FinanceTransaction"
  ADD COLUMN "refundOfId" TEXT,
  ADD COLUMN "refundParticipant" TEXT,
  ADD COLUMN "refundAmountInExpenseCurrency" DECIMAL(65,30);

CREATE INDEX "FinanceTransaction_profileId_refundOfId_idx" ON "FinanceTransaction"("profileId", "refundOfId");

ALTER TABLE "FinanceTransaction" ADD CONSTRAINT "FinanceTransaction_profileId_refundOfId_fkey"
  FOREIGN KEY ("profileId", "refundOfId") REFERENCES "FinanceTransaction"("profileId", "id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "FinanceTransaction" ADD CONSTRAINT "FinanceTransaction_refund_fields_check"
  CHECK (("refundOfId" IS NULL AND "refundParticipant" IS NULL AND "refundAmountInExpenseCurrency" IS NULL)
    OR ("refundOfId" IS NOT NULL AND "refundOfId" <> "id" AND "type" = 'INCOME' AND "purpose" = 'REIMBURSEMENT'
      AND "refundParticipant" IS NOT NULL AND "refundAmountInExpenseCurrency" IS NOT NULL AND "refundAmountInExpenseCurrency" > 0));
