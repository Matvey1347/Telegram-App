import { Prisma } from '@prisma/client';
import { splitConsumerFinanceSharedExpense } from '@telegram-system/shared';
import { prepareFinanceDebtOriginReplacement } from '@consumer-finance/api/ledger/finance-debt-origin-sync';
import { FinanceDebtService } from '@consumer-finance/api/obligations/debts/finance-debt.service';

const account = { id: 'account-1', name: 'Card', currency: 'EUR', type: 'CARD' as const, emoji: null };
const profile = { id: 'profile-1', defaultCurrency: 'EUR', timezone: 'UTC', workspaceId: 'workspace-1' };

function debtRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'debt-existing',
    direction: 'OWED_TO_ME' as const,
    status: 'OPEN' as const,
    name: 'Bob',
    emoji: null,
    amount: new Prisma.Decimal(500),
    currency: 'EUR',
    accountId: account.id,
    account,
    dueAt: new Date('2026-09-20T00:00:00.000Z'),
    scheduleTimezone: 'UTC',
    note: null,
    settledAt: null,
    settlementTransactionId: null,
    settlementReceipts: [],
    originTransactionId: 'lending-transaction',
    version: 3,
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    ...overrides,
  };
}

/** In-memory debt table: enough of Prisma to observe what the use case wrote. */
function harness(existing = debtRow(), pendingReminders = 1) {
  const debts = new Map<string, ReturnType<typeof debtRow>>([[existing.id, existing]]);
  const tx = {
    financeProfile: {
      findUnique: jest.fn().mockResolvedValue({
        ...profile,
        locale: 'en',
        botIntegrationId: 'bot-1',
        telegramBotUserId: 'user-1',
        botIntegration: { workspaceId: 'workspace-1' },
        telegramUser: { telegramChatId: '42', runtimeInstanceId: 'runtime-1', languageCode: 'en' },
      }),
    },
    financeDebt: {
      findFirst: jest.fn(({ where }) => Promise.resolve(debts.get(where.id) ?? null)),
      findUniqueOrThrow: jest.fn(({ where }) => Promise.resolve(debts.get(where.id))),
      create: jest.fn(({ data }) => {
        const row = debtRow({ ...data, id: `debt-${data.name}`, version: 1 });
        debts.set(row.id, row);
        return Promise.resolve(row);
      }),
      updateMany: jest.fn(({ where, data }) => {
        const row = debts.get(where.id);
        if (!row || row.version !== where.version) return Promise.resolve({ count: 0 });
        debts.set(row.id, { ...row, amount: row.amount.plus(data.amount.increment), version: row.version + 1 });
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const ledger = {
    profileContext: jest.fn().mockResolvedValue(profile),
    prepareTransactionRateSource: jest.fn().mockResolvedValue({}),
    prepareTransactionWriteContext: jest.fn().mockResolvedValue({}),
    createTransactionInTransaction: jest.fn((_tx, _profile, input) =>
      Promise.resolve({ id: 'shared-transaction', ...input }),
    ),
  };
  const prisma = {
    financeAccount: { findFirst: jest.fn().mockResolvedValue(account) },
    $transaction: jest.fn((callback) => callback(tx)),
  };
  const delivery = {
    enqueueInTransaction: jest.fn().mockResolvedValue({ scheduledAt: existing.dueAt }),
    cancelPendingInTransaction: jest.fn().mockResolvedValue(pendingReminders),
    notify: jest.fn(),
  };
  const service = new FinanceDebtService(
    prisma as never,
    ledger as never,
    delivery as never,
    { debtDue: jest.fn((input) => ({ text: `${input.debtName} ${input.amount}` })) } as never,
  );
  const share = (input: Record<string, unknown>) =>
    service.createSharedExpense('profile-1', {
      accountId: account.id,
      occurredAt: '2026-09-12T12:00:00.000Z',
      ...input,
    } as never);
  return { tx, ledger, prisma, delivery, debts, share };
}

describe('shared expense with a new and an existing debtor', () => {
  it('creates one debtor, grows the other debt and counts only the exact own share', async () => {
    const { tx, ledger, delivery, debts, share } = harness();
    // 1000 - (333.33 + 333.33) is 333.34000000000003 in binary floats.
    const result = await share({
      amount: '1000',
      participants: [
        { name: 'Ana', amount: '333.33', dueDate: '2026-09-20' },
        { debtId: 'debt-existing', amount: '333.33' },
      ],
    });

    expect(ledger.createTransactionInTransaction.mock.calls[0][2]).toMatchObject({
      type: 'EXPENSE',
      amount: '1000',
      economicAmount: '333.34',
    });
    expect(result.debts).toMatchObject([
      { name: 'Ana', amount: '333.33', originTransactionId: 'shared-transaction' },
      { id: 'debt-existing', name: 'Bob', amount: '833.33', version: 4, originTransactionId: 'lending-transaction' },
    ]);
    expect(tx.financeDebt.create).toHaveBeenCalledTimes(1);
    expect(debts.size).toBe(2);
    // The pending reminder is replaced by one that quotes the grown balance.
    expect(delivery.cancelPendingInTransaction).toHaveBeenCalledWith(tx, { financeDebtId: 'debt-existing' });
    expect(delivery.enqueueInTransaction).toHaveBeenLastCalledWith(
      tx,
      expect.objectContaining({ financeDebtId: 'debt-existing', message: { text: 'Bob 833.33' } }),
    );
  });

  it('accepts float noise in the own share sent by an older cached form', async () => {
    const { ledger, share } = harness();
    await share({
      amount: '1000',
      ownShare: String(1000 - (333.33 + 333.33)),
      participants: [
        { name: 'Ana', amount: '333.33', dueDate: '2026-09-20' },
        { name: 'Bob', amount: '333.33', dueDate: '2026-09-20' },
      ],
    });
    expect(ledger.createTransactionInTransaction.mock.calls[0][2]).toMatchObject({
      amount: '1000',
      economicAmount: '333.34',
    });
  });

  it('does not repeat a reminder that was already sent for the grown debt', async () => {
    const { delivery, share } = harness(debtRow(), 0);
    await share({ amount: '50', participants: [{ debtId: 'debt-existing', amount: '50' }] });
    expect(delivery.enqueueInTransaction).not.toHaveBeenCalled();
  });

  it('rejects the same existing debt listed twice before any write', async () => {
    const { prisma, share } = harness();
    await expect(
      share({
        amount: '100',
        participants: [
          { debtId: 'debt-existing', amount: '10' },
          { debtId: 'debt-existing', amount: '20' },
        ],
      }),
    ).rejects.toThrow('only once');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['a settled debt', { status: 'SETTLED' }, 'Only an open debt owed to you'],
    ['a debt the user owes', { direction: 'I_OWE' }, 'Only an open debt owed to you'],
    ['a debt with repayments', { settlementReceipts: [{ id: 'receipt-1' }] }, 'settlement history'],
    ['another currency', { currency: 'USD' }, 'currency must match'],
  ])('refuses to grow %s and leaves its balance unchanged', async (_case, overrides, message) => {
    const { tx, debts, share } = harness(debtRow(overrides));
    await expect(
      share({ amount: '100', participants: [{ debtId: 'debt-existing', amount: '40' }] }),
    ).rejects.toThrow(message);
    expect(tx.financeDebt.updateMany).not.toHaveBeenCalled();
    expect(debts.get('debt-existing')?.amount.toString()).toBe('500');
  });

  it('rejects an unknown or foreign debt and a concurrent change', async () => {
    const missing = harness();
    await expect(
      missing.share({ amount: '100', participants: [{ debtId: 'debt-of-another-profile', amount: '40' }] }),
    ).rejects.toThrow('Finance debt not found');
    expect(missing.tx.financeDebt.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'debt-of-another-profile', profileId: 'profile-1' } }),
    );

    const raced = harness();
    raced.tx.financeDebt.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      raced.share({ amount: '100', participants: [{ debtId: 'debt-existing', amount: '40' }] }),
    ).rejects.toThrow('changed concurrently');
  });

  it.each([
    ['shares above the payment', '100', ['60', '40.01'], undefined],
    ['a zero share', '100', ['0'], undefined],
    ['a negative share', '100', ['-5'], undefined],
    ['a zero payment', '0', ['0'], undefined],
    ['a different own share from the client', '100', ['25'], '74.99'],
    ['an own share one millionth off', '100', ['25'], '75.000001'],
  ])('rejects %s without opening a transaction', async (_case, amount, shares, ownShare) => {
    const { prisma, share } = harness();
    await expect(
      share({
        amount,
        ownShare,
        participants: shares.map((value) => ({ name: 'Ana', amount: value, dueDate: '2026-09-20' })),
      }),
    ).rejects.toThrow('must equal the paid amount');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('splitConsumerFinanceSharedExpense', () => {
  it.each([
    ['0.3', ['0.1'], { ownShare: '0.2', lent: '0.1' }],
    ['100', ['33.3', '33.4', '33.3'], { ownShare: '0', lent: '100' }],
    ['100.00', ['0.01'], { ownShare: '99.99', lent: '0.01' }],
    ['50', ['10.1', '20.2'], { ownShare: '19.7', lent: '30.3' }],
    ['7', [], { ownShare: '7', lent: '0' }],
  ])('splits %s by %j exactly', (amount, shares, expected) => {
    expect(splitConsumerFinanceSharedExpense(amount, shares)).toEqual(expected);
  });

  it.each([
    ['100', ['100.000000000000000000000000000001']],
    ['100', ['12.']],
    ['1e3', ['1']],
    ['100', ['']],
    ['100', [`0.${'0'.repeat(30)}1`]],
  ])('returns null for %s by %j', (amount, shares) => {
    expect(splitConsumerFinanceSharedExpense(amount, shares)).toBeNull();
  });
});

describe('editing a debt that a shared expense has grown', () => {
  const origin = (amount: string) => ({
    financeTransaction: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'lending-transaction',
        purpose: 'DEBT_REPAYMENT',
        amount: new Prisma.Decimal(amount),
        occurredAt: new Date('2026-08-01T00:00:00.000Z'),
        originatedDebts: [{ id: 'debt-existing' }],
      }),
    },
  });
  const edit = (previousAmount: string, amount: string) => ({
    transactionId: 'lending-transaction',
    previousAmount: new Prisma.Decimal(previousAmount),
    previousAccountId: account.id,
    previousDirection: 'OWED_TO_ME' as const,
    amount: new Prisma.Decimal(amount),
    accountId: account.id,
    direction: 'OWED_TO_ME' as const,
    name: 'Bob',
  });

  it('moves the lending transaction by the edit, not to the grown balance', async () => {
    // Lent 500 in cash, then 333.33 was added by a shared expense.
    const unchanged = await prepareFinanceDebtOriginReplacement(origin('500') as never, profile, edit('833.33', '833.33'));
    expect(unchanged?.dto.amount).toBe('500');
    const raised = await prepareFinanceDebtOriginReplacement(origin('500') as never, profile, edit('833.33', '900'));
    expect(raised?.dto.amount).toBe('566.67');
    const plain = await prepareFinanceDebtOriginReplacement(origin('500') as never, profile, edit('500', '650'));
    expect(plain?.dto.amount).toBe('650');
  });

  it('refuses an edit that would cancel the cash that was actually lent', async () => {
    await expect(
      prepareFinanceDebtOriginReplacement(origin('500') as never, profile, edit('833.33', '333.33')),
    ).rejects.toThrow('cannot drop below');
  });
});
