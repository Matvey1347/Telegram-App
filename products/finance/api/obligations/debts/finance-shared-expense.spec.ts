import { Prisma } from '@prisma/client';
import { splitConsumerFinanceSharedExpense } from '@telegram-system/shared';
import { FinanceDebtService } from '@consumer-finance/api/obligations/debts/finance-debt.service';
import { FinanceTransactionRateSource } from '@consumer-finance/api/ledger/finance-transaction-valuation';

jest.mock('@consumer-finance/api/portability/finance-portability-settlements', () => ({
  ...jest.requireActual('@consumer-finance/api/portability/finance-portability-settlements'),
  lockFinancePreferencesAgainstImport: jest.fn().mockResolvedValue(undefined),
  lockFinanceWriterAgainstImport: jest.fn().mockResolvedValue(undefined),
}));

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
function harness(refundCurrency = account.currency, rate?: string) {
  const cash = { ...account, id: 'cash', currency: refundCurrency };
  const existing = debtRow();
  const debts = new Map<string, ReturnType<typeof debtRow>>([[existing.id, existing]]);
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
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
      create: jest.fn(({ data }) => {
        const row = debtRow({ ...data, id: `debt-${debts.size}`, version: 1 });
        debts.set(row.id, row);
        return Promise.resolve(row);
      }),
    },
  };
  const ledger = {
    profileContext: jest.fn().mockResolvedValue(profile),
    prepareTransactionRateSource: jest.fn().mockResolvedValue(new FinanceTransactionRateSource(new Map(
      rate ? [['PLN:EUR:2026-09-12T12:00:00.000Z', { rate, rateAt: 0 }]] : [],
    ))),
    prepareTransactionWriteContext: jest.fn().mockResolvedValue({ accounts: new Map([[account.id, account], [cash.id, cash]]) }),
    createTransactionInTransaction: jest.fn((_tx, _profile, input) =>
      Promise.resolve({ id: 'shared-transaction', ...input }),
    ),
  };
  const prisma = {
    financeAccount: {
      findFirst: jest.fn().mockResolvedValue(account),
      findMany: jest.fn(({ where }) => Promise.resolve(where.id.in.includes(cash.id) ? [cash] : [])),
    },
    $transaction: jest.fn((callback) => callback(tx)),
  };
  const delivery = {
    enqueueInTransaction: jest.fn().mockResolvedValue({ scheduledAt: existing.dueAt }),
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
  const recorded = () => ledger.createTransactionInTransaction.mock.calls[0]?.[2];
  return { tx, prisma, debts, share, recorded, ledger };
}

const person = (name: string, amount: string) => ({ name, amount, dueDate: '2026-09-20' });

describe('shared expense with cash reimbursement', () => {
  it.each([
    ['account-1', 'EUR', '30', undefined],
    ['cash', 'EUR', '30', undefined],
    ['cash', 'PLN', '120', '0.25'],
  ])('records a reimbursement of %s %s', async (accountId, currency, amount, rate) => {
    const { share, recorded, ledger } = harness(currency, rate);
    const result = await share({ amount: '120', participants: [{
      ...person('Ana', '30'), refund: { accountId, amount },
    }] });
    expect(recorded()).toMatchObject({ amount: '120', economicAmount: '90' });
    expect(result.debts).toEqual([]);
    expect(result.transaction.refunds).toEqual([expect.objectContaining({
      accountId, amount, amountInExpenseCurrency: '30', name: 'Ana',
    })]);
    expect(ledger.createTransactionInTransaction.mock.calls[1]?.[2]).toMatchObject({
      accountId, amount, type: 'INCOME', purpose: 'REIMBURSEMENT',
    });
  });

  it('creates only the unpaid portion of the cash participant’s debt alongside other debts', async () => {
    const { share, recorded } = harness();
    const result = await share({ amount: '120', participants: [
      { ...person('Ana', '40'), refund: { accountId: 'cash', amount: '30' } },
      person('Bob', '20'),
    ] });
    expect(recorded()).toMatchObject({ economicAmount: '60' });
    expect(result.debts).toMatchObject([{ amount: '10' }, { amount: '20' }]);
  });

  it.each([
    ['0.24998', '120', true],
    ['0.25002', '120', true],
    ['0.25002', '120.03', false],
  ])('validates a foreign refund at the expense precision (%s × %s)', async (rate, amount, fits) => {
    const { share } = harness('PLN', rate);
    const save = share({ amount: '120', participants: [{
      name: 'Ana', amount: '30', refund: { accountId: 'cash', amount },
    }] });
    if (!fits) {
      await expect(save).rejects.toThrow('Refund exceeds');
      return;
    }
    await expect(save).resolves.toMatchObject({
      debts: [],
      transaction: { economicAmount: '90', refunds: [{ amountInExpenseCurrency: '30' }] },
    });
  });

  it.each([
    ['cash', 'EUR', '0', 'positive'],
    ['cash', 'EUR', '-1', 'positive'],
    ['cash', 'EUR', '30.01', 'exceeds'],
    ['cash', 'PLN', '30', 'exchange rate'],
    ['unavailable-account', 'EUR', '30', 'account not found'],
  ])('rejects invalid refund %s %s %s before writing', async (accountId, currency, amount, error) => {
    const { share, ledger } = harness(currency);
    await expect(share({ amount: '120', participants: [{
      ...person('Ana', '30'), refund: { accountId, amount },
    }] })).rejects.toThrow(error);
    expect(ledger.createTransactionInTransaction).not.toHaveBeenCalled();
  });
});

describe('shared expense with a new and an existing debtor', () => {
  it('records the payment with the exact own share when two people split it', async () => {
    const { debts, share, recorded } = harness();
    // "Bob" already has an open debt; "Ana" is new. The own share is omitted:
    // 1000 - (333.33 + 333.33) is 333.34000000000003 in binary floats.
    const result = await share({
      amount: '1000',
      participants: [person('Ana', '333.33'), person('Bob', '333.33')],
    });

    expect(recorded()).toMatchObject({ type: 'EXPENSE', amount: '1000', economicAmount: '333.34' });
    expect(result.debts).toMatchObject([
      { name: 'Ana', amount: '333.33', originTransactionId: 'shared-transaction' },
      { name: 'Bob', amount: '333.33', originTransactionId: 'shared-transaction' },
    ]);
    // The existing debt keeps its own balance; the new share is a separate debt.
    expect(debts.get('debt-existing')).toMatchObject({ amount: new Prisma.Decimal(500), version: 3 });
    expect(debts.size).toBe(3);
  });

  it.each([
    ['the float own share an older cached form sends', '1000', ['333.33', '333.33'], String(1000 - 666.66), '333.34'],
    ['float noise written with an exponent', '0.3', ['0.1', '0.2'], String(0.3 - (0.1 + 0.2)), '0'],
    ['a full split with no own share', '100', ['33.3', '33.4', '33.3'], '0', '0'],
    ['the same person listed twice', '90', ['30', '30'], '30', '30'],
  ])('accepts %s', async (_case, amount, shares, ownShare, economicAmount) => {
    const { share, recorded } = harness();
    const result = await share({
      amount,
      ownShare,
      participants: shares.map((value) => person('Bob', value)),
    });
    expect(recorded()).toMatchObject({ amount, economicAmount });
    expect(result.debts).toHaveLength(shares.length);
  });

  it.each([
    ['shares one cent above the payment', '100', ['60', '40.01'], undefined, 'within the payment'],
    ['a zero share', '100', ['0'], undefined, 'within the payment'],
    ['a negative share', '100', ['-5'], undefined, 'within the payment'],
    ['a zero payment', '0', ['0'], undefined, 'within the payment'],
    ['an unfinished decimal', '100', ['12.'], undefined, 'within the payment'],
    ['a different own share from the client', '100', ['25'], '74.99', 'must equal the paid amount'],
    ['an own share one millionth off', '100', ['25'], '75.000001', 'must equal the paid amount'],
    ['an own share that is not a number', '100', ['25'], 'seventy-five', 'must equal the paid amount'],
    ['an own share one unit off on a large payment', '10000000000', ['2500000000'], '7499999999', 'must equal the paid amount'],
    ['a payment padded with a space', '100 ', ['25'], undefined, 'within the payment'],
  ])('rejects %s without opening a transaction', async (_case, amount, shares, ownShare, message) => {
    const { prisma, share } = harness();
    await expect(
      share({ amount, ownShare, participants: shares.map((value) => person('Ana', value)) }),
    ).rejects.toThrow(message);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('splitConsumerFinanceSharedExpense', () => {
  const widest = `${'9'.repeat(35)}.${'9'.repeat(30)}`;
  const smallest = `0.${'0'.repeat(29)}1`;
  it.each([
    ['0.3', ['0.1'], { ownShare: '0.2', lent: '0.1' }],
    ['100', ['33.3', '33.4', '33.3'], { ownShare: '0', lent: '100' }],
    ['100.00', ['0.01'], { ownShare: '99.99', lent: '0.01' }],
    ['50', ['10.1', '20.2'], { ownShare: '19.7', lent: '30.3' }],
    ['+5', ['.5'], { ownShare: '4.5', lent: '0.5' }],
    ['7', [], { ownShare: '7', lent: '0' }],
    [widest, [smallest], { ownShare: `${'9'.repeat(35)}.${'9'.repeat(29)}8`, lent: smallest }],
  ])('splits %s by %j exactly', (amount, shares, expected) => {
    expect(splitConsumerFinanceSharedExpense(amount, shares)).toEqual(expected);
  });

  it.each([
    ['100', ['100.000000000000000000000000000001']],
    ['100', ['12.']],
    ['100', ['.']],
    ['100', ['+']],
    ['1e3', ['1']],
    ['100', ['']],
    ['100', [' 25']],
    ['100', [`0.${'0'.repeat(30)}1`]],
    ['1'.repeat(36), ['1']],
  ])('returns null for %s by %j', (amount, shares) => {
    expect(splitConsumerFinanceSharedExpense(amount, shares)).toBeNull();
  });
});
