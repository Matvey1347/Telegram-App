import { Prisma } from '@prisma/client';
import { financeTransactionView } from '@consumer-finance/api/ledger/finance-transaction-view';

describe('financeTransactionView', () => {
  const transaction = {
    id: 'transaction-1',
    accountId: 'account-1',
    categoryId: null,
    type: 'EXPENSE',
    purpose: 'ORDINARY',
    amount: new Prisma.Decimal(25),
    economicAmount: new Prisma.Decimal(25),
    currency: 'PLN',
    necessity: 'UNSPECIFIED',
    valuationCurrency: null,
    amountInValuationCurrency: null,
    exchangeRateToValuation: null,
    valuationRateAt: null,
    occurredAt: new Date('2026-10-03T10:00:00Z'),
    description: 'Subscription',
    merchantDisplay: null,
    merchantNormalized: null,
    source: 'MINI_APP',
    deletedAt: null,
    account: null,
    category: null,
    items: [],
  } as const;

  it('includes the linked recurring payment in history rows', () => {
    const result = financeTransactionView({
      ...transaction,
      recurringPaymentOccurrence: { recurringPaymentId: 'payment-1' },
    } as Parameters<typeof financeTransactionView>[0]);
    expect(result.recurringPaymentId).toBe('payment-1');
    expect(result.economicAmount).toBe('25');
  });

  it('keeps one-off operations unlinked', () => {
    const result = financeTransactionView({
      ...transaction,
      recurringPaymentOccurrence: null,
    } as Parameters<typeof financeTransactionView>[0]);
    expect(result.recurringPaymentId).toBeNull();
  });
  describe('splits', () => {
    const view = (items: { categoryId: string | null; totalAmount: number; currency?: string }[], extra = {}) =>
      financeTransactionView({
        ...transaction,
        recurringPaymentOccurrence: null,
        amount: new Prisma.Decimal(100),
        items: items.map((item) => ({
          categoryId: item.categoryId,
          currency: item.currency ?? 'PLN',
          totalAmount: new Prisma.Decimal(item.totalAmount),
        })),
        ...extra,
      } as unknown as Parameters<typeof financeTransactionView>[0]);

    it('exposes category parts that add up to the amount, cents included', () => {
      const result = view([
        { categoryId: 'a', totalAmount: 33.34 },
        { categoryId: 'b', totalAmount: 33.33 },
        { categoryId: 'c', totalAmount: 33.33 },
      ]);
      expect(result.splits).toEqual([
        { categoryId: 'a', amount: '33.34' },
        { categoryId: 'b', amount: '33.33' },
        { categoryId: 'c', amount: '33.33' },
      ]);
      expect(result.itemCount).toBe(3);
    });

    it('keeps a part whose category was deleted as uncategorized', () => {
      const result = view([
        { categoryId: 'a', totalAmount: 50 },
        { categoryId: null, totalAmount: 50 },
      ]);
      expect(result.splits).toEqual([
        { categoryId: 'a', amount: '50' },
        { categoryId: null, amount: '50' },
      ]);
    });

    it.each([
      ['a single item', [{ categoryId: 'a', totalAmount: 100 }], {}],
      ['parts that do not add up', [{ categoryId: 'a', totalAmount: 60 }, { categoryId: 'b', totalAmount: 30 }], {}],
      ['items without any category', [{ categoryId: null, totalAmount: 50 }, { categoryId: null, totalAmount: 50 }], {}],
      ['a different item currency', [{ categoryId: 'a', totalAmount: 50, currency: 'USD' }, { categoryId: 'b', totalAmount: 50 }], {}],
      ['a zero item', [{ categoryId: 'a', totalAmount: 0 }, { categoryId: 'b', totalAmount: 100 }], {}],
      ['a negative item', [{ categoryId: 'a', totalAmount: -10 }, { categoryId: 'b', totalAmount: 110 }], {}],
      ['a non-positive transaction', [{ categoryId: 'a', totalAmount: 50 }, { categoryId: 'b', totalAmount: -50 }], { amount: new Prisma.Decimal(0) }],
      ['income', [{ categoryId: 'a', totalAmount: 50 }, { categoryId: 'b', totalAmount: 50 }], { type: 'INCOME' }],
      ['a non-ordinary purpose', [{ categoryId: 'a', totalAmount: 50 }, { categoryId: 'b', totalAmount: 50 }], { purpose: 'DEBT_REPAYMENT' }],
    ])('omits splits for %s', (_name, items, extra) => {
      expect(view(items, extra).splits).toBeUndefined();
    });
  });
});
