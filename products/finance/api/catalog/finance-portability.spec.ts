import { Prisma } from '@prisma/client';
import { Logger } from '@nestjs/common';
import { validateFinanceImportDocument } from '@consumer-finance/api/portability/finance-import-validator';
import { exportFinanceData } from '@consumer-finance/api/catalog/finance-portability';

const empty = () => ({ findMany: jest.fn().mockResolvedValue([]) });

describe('exportFinanceData', () => {
  function fixture() {
    const models = {
      financeProfile: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          displayName: 'Personal finance',
          defaultCurrency: 'UAH',
          timezone: 'Europe/Kyiv',
          locale: 'uk',
        }),
      },
      financeAccount: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'account-1',
            name: 'Cash',
            emoji: '💵',
            type: 'CASH',
            currency: 'UAH',
            openingBalance: new Prisma.Decimal(10),
            archivedAt: null,
          },
        ]),
      },
      financeCategory: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'category-1',
            parentId: null,
            name: 'Food',
            emoji: '🍽️',
            type: 'EXPENSE',
            necessity: 'DISCRETIONARY',
            key: null,
            archivedAt: null,
          },
        ]),
      },
      financeTransaction: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'transaction-1',
            accountId: 'account-1',
            categoryId: null,
            type: 'EXPENSE',
            purpose: 'DEBT_REPAYMENT',
            amount: new Prisma.Decimal('2.50'),
            economicAmount: new Prisma.Decimal(0),
            occurredAt: new Date('2026-09-08T09:00:00.000Z'),
            description: 'Coffee debt',
            merchantDisplay: null,
            items: [],
          },
          {
            id: 'transaction-origin',
            accountId: 'account-1',
            categoryId: null,
            type: 'INCOME',
            purpose: 'PASS_THROUGH',
            amount: new Prisma.Decimal('2.50'),
            economicAmount: new Prisma.Decimal(0),
            occurredAt: new Date('2026-09-07T09:00:00.000Z'),
            description: 'Coffee debt',
            merchantDisplay: null,
            items: [],
          },
        ]),
      },
      financeTransfer: empty(),
      financeSpendingLimit: empty(),
      financeReminder: empty(),
      financeSavingsGoal: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'goal-1',
            name: 'Reserve',
            targetAmount: new Prisma.Decimal(1000),
            legacyUnlinkedAmount: new Prisma.Decimal(25),
            currency: 'UAH',
            targetDate: null,
            note: null,
            status: 'ACTIVE',
          },
        ]),
      },
      financeSavingsMovement: empty(),
      financeInvestment: empty(),
      financeInvestmentCashFlow: empty(),
      financeInvestmentValuation: empty(),
      financeDebt: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'debt-1',
            accountId: 'account-1',
            originTransactionId: 'transaction-origin',
            settlementTransactionId: 'transaction-1',
            direction: 'I_OWE',
            status: 'SETTLED',
            name: 'Coffee debt',
            emoji: '☕',
            amount: new Prisma.Decimal(0),
            dueAt: new Date('2026-09-08T08:00:00.000Z'),
            scheduleTimezone: 'Europe/Kyiv',
            note: null,
            settledAt: new Date('2026-09-08T09:00:00.000Z'),
            version: 2,
          },
        ]),
      },
      financeRecurringPayment: empty(),
      financeDebtSettlementReceipt: empty(),
      financeDebtGrowth: empty(),
      financeMerchantMapping: empty(),
      financeDataExportReceipt: {
        create: jest.fn().mockResolvedValue({ id: 'export-1' }),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
      },
    };
    const prisma = {
      ...models,
      $transaction: jest.fn((action: (tx: typeof models) => unknown) =>
        action(models),
      ),
    };
    return { models, prisma };
  }

  it('exports the original monthly anchor when February has fewer days', async () => {
    const { models, prisma } = fixture();
    models.financeRecurringPayment.findMany.mockResolvedValueOnce([{
      id: 'payment-1', accountId: 'account-1', categoryId: null,
      name: 'Rent', amount: new Prisma.Decimal(100), recurrence: 'MONTHLY',
      intervalCount: 1, anchorDay: 31, anchorMonth: null,
      emoji: null, version: 1, revisions: [],
      nextOccurrenceAt: new Date('2027-02-28T09:00:00.000Z'),
      scheduleTimezone: 'Europe/Kyiv', note: null, status: 'ACTIVE',
      necessity: 'UNSPECIFIED',
    }] as never);
    const result = await exportFinanceData(prisma as never, 'profile-1');
    expect(result.data.regularPayments?.[0]).toMatchObject({ anchorDay: 31 });
  });

  it('exports v1 without debts and excludes generated investment transactions', async () => {
    const { models, prisma } = fixture();
    models.financeDebt.findMany.mockResolvedValueOnce([]);
    const result = await exportFinanceData(prisma as never, 'profile-1');

    expect(validateFinanceImportDocument(result)).toBe(result);
    expect(result).toMatchObject({
      format: 'telegram-system.consumer-finance',
      version: 1,
      mode: 'ADD',
      settings: { displayName: 'Personal finance' },
      data: {
        accounts: [{ ref: 'account-1', openingBalance: '10' }],
        categories: [{ ref: 'category-1', necessity: 'DISCRETIONARY' }],
        transactions: expect.arrayContaining([
          expect.objectContaining({ ref: 'transaction-1', amount: '2.5' }),
        ]),
        savingsGoals: [{ ref: 'goal-1', initialAmount: '25' }],
        debts: [],
      },
    });
    expect(prisma.financeTransaction.findMany).toHaveBeenCalledWith({
      where: {
        profileId: 'profile-1',
        deletedAt: null,
        purpose: {
          notIn: ['INVESTMENT_CONTRIBUTION', 'INVESTMENT_RETURN'],
        },
      },
      include: {
        items: true,
        recurringPaymentOccurrence: { select: {
          recurringPaymentId: true, scheduledFor: true, scheduledAmount: true,
          paidAmount: true, currency: true, advancesSchedule: true,
          confirmedAt: true, futureAmountAppliedAt: true,
          configVersion: true,
        } },
      },
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: 5_000,
      timeout: 30_000,
    });
    expect(models.financeDataExportReceipt.create).toHaveBeenCalledWith({
      data: {
        profileId: 'profile-1',
        formatVersion: 1,
        exportedCount: 5,
        counts: {
          accounts: 1,
          categories: 1,
          transactions: 2,
          savingsGoals: 1,
        },
      },
    });
    expect(models.financeDebtSettlementReceipt.findMany).not.toHaveBeenCalled();
  });

  it.each([false, true])('exports a payment history after its account changes (growth=%s)', async (withGrowth) => {
    const { models, prisma } = fixture();
    const account = { id: 'old-account', name: 'Old', emoji: null, type: 'CASH', currency: 'UAH', openingBalance: new Prisma.Decimal(0), archivedAt: null };
    models.financeAccount.findMany.mockResolvedValueOnce([account, { ...account, id: 'new-account' }, { ...account, id: 'account-1' }]);
    const existing = await models.financeTransaction.findMany();
    models.financeTransaction.findMany.mockResolvedValueOnce([...existing, {
      id: 'old-payment', accountId: 'old-account', categoryId: null, type: 'EXPENSE', purpose: 'ORDINARY',
      amount: new Prisma.Decimal(5), economicAmount: new Prisma.Decimal(5), occurredAt: new Date('2026-09-01T00:00:00Z'),
      description: null, merchantDisplay: null, items: [], recurringPaymentOccurrence: {
        recurringPaymentId: 'payment', scheduledFor: new Date('2026-09-01T00:00:00Z'),
        scheduledAmount: new Prisma.Decimal(5), paidAmount: new Prisma.Decimal(5), currency: 'UAH',
        advancesSchedule: true, confirmedAt: new Date('2026-09-01T00:00:00Z'), futureAmountAppliedAt: null,
        configVersion: 1,
      },
    }] as never);
    models.financeRecurringPayment.findMany.mockResolvedValueOnce([{
      id: 'payment', accountId: 'new-account', categoryId: null, name: 'Payment', amount: new Prisma.Decimal(5),
      recurrence: 'MONTHLY', intervalCount: 1, nextOccurrenceAt: new Date('2026-10-01T00:00:00Z'),
      emoji: null, version: 1, revisions: [],
      scheduleTimezone: 'UTC', note: null, status: 'ACTIVE', necessity: 'UNSPECIFIED',
    }] as never);
    if (withGrowth) models.financeDebtGrowth.findMany.mockResolvedValueOnce([{
      id: 'growth', debtId: 'debt-1', transactionId: 'transaction-origin', amount: new Prisma.Decimal(1), createdAt: new Date('2026-09-07T10:00:00Z'),
    }] as never);
    const document = await exportFinanceData(prisma as never, 'profile-1');
    expect(validateFinanceImportDocument(document)).toBe(document);
    expect(document.data.transactions).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: 'old-payment', accountRef: 'old-account', recurringPaymentRef: 'payment' }),
    ]));
  });

  it('exports profile-scoped growth references and exact amounts', async () => {
    const { models, prisma } = fixture();
    models.financeDebtGrowth.findMany.mockResolvedValueOnce([
      {
        id: 'growth',
        debtId: 'debt-1',
        transactionId: 'transaction-origin',
        amount: new Prisma.Decimal('0.123456789123456789'),
        createdAt: new Date('2026-09-07T10:00:00Z'),
      },
    ]);
    const document = await exportFinanceData(prisma as never, 'profile-1');
    expect(models.financeDebtGrowth.findMany).toHaveBeenCalledWith({
      where: { profileId: 'profile-1' },
    });
    expect(document.version === 2 && document.data.debtGrowths).toEqual([
      {
        ref: 'growth',
        debtRef: 'debt-1',
        transactionRef: 'transaction-origin',
        amount: '0.123456789123456789',
        createdAt: '2026-09-07T10:00:00.000Z',
      },
    ]);
    expect(validateFinanceImportDocument(document)).toBe(document);
  });

  it('refuses to export growth linked to a transaction missing from the snapshot', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { models, prisma } = fixture();
    models.financeDebtGrowth.findMany.mockResolvedValueOnce([
      {
        id: 'growth',
        debtId: 'debt-1',
        transactionId: 'missing',
        amount: new Prisma.Decimal(1),
        createdAt: new Date('2026-09-07T10:00:00Z'),
      },
    ]);
    await expect(
      exportFinanceData(prisma as never, 'profile-1'),
    ).rejects.toMatchObject({ status: 409 });
    expect(models.financeDataExportReceipt.create).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith({ code: 'FINANCE_IMPORT_INVALID', path: 'data.debtGrowths[0].transactionRef' });
    warn.mockRestore();
  });

  it('exports debts with v2 links and accepts legacy settled debts without receipts', async () => {
    const { models, prisma } = fixture();
    const exported = await exportFinanceData(prisma as never, 'profile-1');

    expect(validateFinanceImportDocument(exported)).toBe(exported);
    expect(exported).toMatchObject({
      version: 2,
      mode: 'ADD',
      data: {
        debts: [
          {
            ref: 'debt-1',
            amount: '0',
            originTransactionRef: 'transaction-origin',
            settlementTransactionRef: 'transaction-1',
            emoji: '☕',
            version: 2,
          },
        ],
        debtSettlementHistory: [],
      },
    });
    expect(models.financeDataExportReceipt.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ formatVersion: 2, exportedCount: 6 }),
    });
  });

  it('exports importable receipt relationships and immutable valuations without command internals', async () => {
    const { models, prisma } = fixture();
    models.financeDebtSettlementReceipt.findMany.mockResolvedValueOnce([
      {
        id: 'receipt-1',
        debtId: 'debt-1',
        transactionId: 'transaction-1',
        clientCommandId: 'private-command',
        requestFingerprint: 'private-fingerprint',
        response: { private: true },
        amount: new Prisma.Decimal('2.5'),
        currency: 'UAH',
        balanceBefore: new Prisma.Decimal('2.5'),
        balanceAfter: new Prisma.Decimal(0),
        occurredAt: new Date('2026-09-08T09:00:00Z'),
        createdAt: new Date('2026-09-08T09:00:01Z'),
        transaction: {
          amountInDefaultCurrency: new Prisma.Decimal('2.5'),
          exchangeRateToDefault: new Prisma.Decimal(1),
          valuationCurrency: 'USD',
          amountInValuationCurrency: new Prisma.Decimal('0.06'),
          economicAmountInValuationCurrency: new Prisma.Decimal(0),
          exchangeRateToValuation: new Prisma.Decimal('0.024'),
          valuationRateAt: new Date('2026-09-08T08:00:00Z'),
        },
      },
    ]);

    const exported = await exportFinanceData(prisma as never, 'profile-1');

    expect(validateFinanceImportDocument(exported)).toBe(exported);
    expect(exported.version).toBe(2);
    if (exported.version !== 2)
      throw new Error('Expected settlement export v2');
    expect(exported.data.debtSettlementHistory).toEqual([
      {
        ref: 'receipt-1',
        debtRef: 'debt-1',
        transactionRef: 'transaction-1',
        amount: '2.5',
        currency: 'UAH',
        balanceBefore: '2.5',
        balanceAfter: '0',
        occurredAt: '2026-09-08T09:00:00.000Z',
        createdAt: '2026-09-08T09:00:01.000Z',
        valuation: {
          amountInDefaultCurrency: '2.5',
          exchangeRateToDefault: '1',
          valuationCurrency: 'USD',
          amountInValuationCurrency: '0.06',
          economicAmountInValuationCurrency: '0',
          exchangeRateToValuation: '0.024',
          valuationRateAt: '2026-09-08T08:00:00.000Z',
        },
      },
    ]);
    expect(models.financeDataExportReceipt.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        formatVersion: 2,
        exportedCount: 7,
        counts: expect.objectContaining({ debts: 1, debtSettlementHistory: 1 }),
      }),
    });
  });
});
