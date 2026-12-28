import { clearFinanceDataForReplacement } from '@consumer-finance/api/portability/finance-import-replace';

function model() {
  return { updateMany: jest.fn(), deleteMany: jest.fn() };
}

describe('clearFinanceDataForReplacement', () => {
  it('clears only profile-scoped ledger and planning data in dependency order', async () => {
    const tx = {
      financeInvestmentValuation: model(),
      financeRecurringPaymentOccurrence: model(),
      financeInvestmentCashFlow: model(),
      financeSavingsMovement: model(),
      financeDebtSettlementReceipt: model(),
      financeDebtGrowth: model(),
      financeDebt: model(),
      financeRecurringPayment: model(),
      financeInvestment: model(),
      financeSavingsGoal: model(),
      financeReminder: model(),
      financeSpendingLimit: model(),
      financeTransfer: model(),
      financeTransaction: model(),
      financeMerchantMapping: model(),
      financeCategory: model(),
      financeAccount: model(),
      financePendingProposal: model(),
      financeChatFlow: model(),
    };

    await clearFinanceDataForReplacement(tx as never, 'profile-1');

    expect(tx.financeInvestmentValuation.updateMany).toHaveBeenCalledWith({
      where: { profileId: 'profile-1' },
      data: { correctsValuationId: null },
    });
    for (const value of Object.values(tx)) {
      if (
        'deleteMany' in value &&
        value.deleteMany !== tx.financeInvestmentValuation.deleteMany &&
        value.deleteMany !== tx.financeMerchantMapping.deleteMany
      ) {
        expect(value.deleteMany).toHaveBeenCalledWith({
          where: { profileId: 'profile-1' },
        });
      }
    }
    expect(tx.financeInvestmentValuation.deleteMany).toHaveBeenCalledWith({
      where: { profileId: 'profile-1' },
    });
    const [deleteSettlements] =
      tx.financeDebtSettlementReceipt.deleteMany.mock.invocationCallOrder;
    expect(deleteSettlements).toBeLessThan(
      tx.financeDebt.deleteMany.mock.invocationCallOrder[0],
    );
    expect(deleteSettlements).toBeLessThan(
      tx.financeTransaction.deleteMany.mock.invocationCallOrder[0],
    );
    expect(
      tx.financeDebtGrowth.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.financeDebt.deleteMany.mock.invocationCallOrder[0]);
    expect(
      tx.financeDebtGrowth.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(
      tx.financeTransaction.deleteMany.mock.invocationCallOrder[0],
    );
    expect(tx.financeMerchantMapping.deleteMany).not.toHaveBeenCalled();
    expect(tx).not.toHaveProperty('financeDataImportReceipt');
  });
});
