import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FinanceDebtService } from '@consumer-finance/api/obligations/debts/finance-debt.service';

jest.mock('@consumer-finance/api/portability/finance-portability-settlements', () => ({
  ...jest.requireActual('@consumer-finance/api/portability/finance-portability-settlements'),
  lockFinancePreferencesAgainstImport: jest.fn().mockResolvedValue(undefined),
  lockFinanceWriterAgainstImport: jest.fn().mockResolvedValue(undefined),
}));

const account = {
  id: 'account-1',
  name: 'Card',
  currency: 'EUR',
  type: 'CARD' as const,
  emoji: null,
};

function debtRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'debt-1',
    direction: 'I_OWE' as const,
    status: 'OPEN' as const,
    name: 'Alex',
    emoji: null,
    amount: new Prisma.Decimal(50),
    currency: 'EUR',
    accountId: account.id,
    account,
    dueAt: new Date('2026-09-01T00:00:00.000Z'),
    scheduleTimezone: 'UTC',
    note: null,
    settledAt: null,
    settlementTransactionId: null,
    originTransactionId: null,
    version: 1,
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    ...overrides,
  };
}

function obligationProfile() {
  return {
    id: 'profile-1',
    defaultCurrency: 'USD',
    timezone: 'UTC',
    locale: 'en',
    botIntegrationId: 'bot-1',
    telegramBotUserId: 'user-1',
    botIntegration: { workspaceId: 'workspace-1' },
    telegramUser: {
      telegramChatId: '42',
      runtimeInstanceId: 'runtime-1',
      languageCode: 'en',
    },
  };
}

describe('FinanceDebtService', () => {
  it('creates one shared payment and individual receivables atomically', async () => {
    const rates = { resolve: jest.fn() };
    const writeContext = { accounts: new Map(), categories: new Map(), rates };
    const ledger = {
      profileContext: jest.fn().mockResolvedValue({
        id: 'profile-1',
        defaultCurrency: 'EUR',
        timezone: 'UTC',
        workspaceId: 'workspace-1',
      }),
      prepareTransactionRateSource: jest.fn().mockResolvedValue(rates),
      prepareTransactionWriteContext: jest.fn().mockResolvedValue(writeContext),
      createTransactionInTransaction: jest.fn().mockResolvedValue({
        id: 'shared-transaction',
        amount: '100',
        economicAmount: '25',
      }),
    };
    const tx = {
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue(obligationProfile()),
      },
      financeDebt: {
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve(
            debtRow({
              id: `debt-${data.name}`,
              name: data.name,
              amount: data.amount,
              direction: 'OWED_TO_ME',
              originTransactionId: data.originTransactionId,
            }),
          ),
        ),
      },
    };
    const prisma = {
      financeAccount: { findFirst: jest.fn().mockResolvedValue(account) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const delivery = {
      enqueueInTransaction: jest.fn().mockResolvedValue({ scheduledAt: null }),
      notify: jest.fn(),
    };
    const presentation = {
      debtDue: jest.fn().mockReturnValue({ text: 'Due' }),
    };
    const service = new FinanceDebtService(
      prisma as never,
      ledger as never,
      delivery as never,
      presentation as never,
    );

    const result = await service.createSharedExpense('profile-1', {
      accountId: account.id,
      amount: '100',
      ownShare: '25',
      description: 'Dinner',
      occurredAt: '2026-09-12T12:00:00.000Z',
      necessity: 'DISCRETIONARY',
      participants: [
        { name: 'Ana', amount: '25', dueDate: '2026-09-20' },
        { name: 'Bob', amount: '25', dueDate: '2026-09-20' },
        { name: 'Chris', amount: '25', dueDate: '2026-09-20' },
      ],
    });

    expect(result).toMatchObject({
      transaction: { id: 'shared-transaction', economicAmount: '25' },
      debts: [
        { name: 'Ana', originTransactionId: 'shared-transaction' },
        { name: 'Bob', originTransactionId: 'shared-transaction' },
        { name: 'Chris', originTransactionId: 'shared-transaction' },
      ],
    });
    expect(ledger.createTransactionInTransaction).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      expect.objectContaining({
        type: 'EXPENSE',
        amount: '100',
        economicAmount: '25',
      }),
      'MINI_APP',
      undefined,
      writeContext,
      undefined,
    );
    expect(tx.financeDebt.create).toHaveBeenCalledTimes(3);
  });

  it('rejects a shared expense whose shares do not equal the payment', async () => {
    const prisma = { $transaction: jest.fn() };
    await expect(
      new FinanceDebtService(
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
      ).createSharedExpense('profile-1', {
        accountId: account.id,
        amount: '100',
        ownShare: '25',
        occurredAt: '2026-09-12T12:00:00.000Z',
        participants: [{ name: 'Ana', amount: '25', dueDate: '2026-09-20' }],
      }),
    ).rejects.toThrow('must equal the paid amount');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('keeps debt lists bounded, profile-scoped, and derives exact overdue state', async () => {
    const overdue = debtRow({ dueAt: new Date('2020-01-01T00:00:00.000Z') });
    const prisma = {
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
      },
      financeDebt: { findMany: jest.fn().mockResolvedValue([overdue]) },
    };
    const service = new FinanceDebtService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      service.list('profile-1', { status: 'OPEN', limit: 25 }),
    ).resolves.toMatchObject({ items: [{ id: 'debt-1', isOverdue: true }] });
    expect(prisma.financeDebt.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { profileId: 'profile-1', status: 'OPEN' },
        take: 26,
      }),
    );
  });

  it('removes a debt and its exclusive ledger transactions atomically', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      financeDebt: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'debt-1',
          version: 1,
          settlementReceipts: [],
          growths: [],
          originTransactionId: 'origin-transaction',
          settlementTransactionId: 'settlement-transaction',
        }),
        count: jest.fn().mockResolvedValue(0),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      financeTransaction: {
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    const prisma = { $transaction: jest.fn((callback) => callback(tx)) };
    const delivery = { reschedule: jest.fn().mockResolvedValue(undefined) };
    const service = new FinanceDebtService(
      prisma as never,
      {} as never,
      delivery as never,
      {} as never,
    );

    await expect(service.remove('profile-1', 'debt-1')).resolves.toEqual({
      deleted: true,
    });
    expect(tx.financeDebt.deleteMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'debt-1', profileId: 'profile-1', version: 1, growths: { none: {} } }),
    });
    expect(tx.financeTransaction.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['settlement-transaction', 'origin-transaction'] },
        profileId: 'profile-1',
        deletedAt: null,
        debtGrowths: { none: {} },
      },
      data: { deletedAt: expect.any(Date) },
    });
    expect(delivery.reschedule).toHaveBeenCalledWith();
  });

  it('keeps a shared-expense transaction when another debt still originates from it', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      financeDebt: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'debt-1',
          version: 1,
          settlementReceipts: [],
          growths: [],
          originTransactionId: 'shared-transaction',
          settlementTransactionId: null,
        }),
        count: jest.fn().mockResolvedValue(1),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      financeTransaction: { updateMany: jest.fn() },
    };
    const prisma = { $transaction: jest.fn((callback) => callback(tx)) };
    const service = new FinanceDebtService(
      prisma as never,
      {} as never,
      { reschedule: jest.fn().mockResolvedValue(undefined) } as never,
      {} as never,
    );

    await service.remove('profile-1', 'debt-1');

    expect(tx.financeTransaction.updateMany).not.toHaveBeenCalled();
  });

  it('creates a profile-scoped debt with server-derived currency and one atomic delivery', async () => {
    const row = debtRow();
    const linked = debtRow({ originTransactionId: 'debt-transaction' });
    const rates = { resolve: jest.fn() };
    const writeContext = { accounts: new Map(), categories: new Map(), rates };
    const tx = {
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue(obligationProfile()),
      },
      financeAccount: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: account.id, currency: 'EUR' }),
      },
      financeDebt: {
        create: jest.fn().mockResolvedValue(row),
        update: jest.fn().mockResolvedValue(linked),
      },
    };
    const prisma = {
      financeAccount: {
        findFirst: jest.fn().mockResolvedValue({ id: account.id, currency: 'EUR' }),
      },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const ledger = {
      profileContext: jest.fn().mockResolvedValue({
        id: 'profile-1',
        defaultCurrency: 'EUR',
        timezone: 'UTC',
        workspaceId: 'workspace-1',
      }),
      prepareTransactionRateSource: jest.fn().mockResolvedValue(rates),
      prepareTransactionWriteContext: jest.fn().mockResolvedValue(writeContext),
      createTransactionInTransaction: jest.fn().mockResolvedValue({
        id: 'debt-transaction',
      }),
    };
    const delivery = {
      enqueueInTransaction: jest
        .fn()
        .mockResolvedValue({ scheduledAt: row.dueAt }),
      notify: jest.fn(),
      reschedule: jest.fn().mockResolvedValue(undefined),
    };
    const presentation = {
      debtDue: jest.fn().mockReturnValue({ text: 'Due' }),
    };
    const service = new FinanceDebtService(
      prisma as never,
      ledger as never,
      delivery as never,
      presentation as never,
    );

    await expect(
      service.create('profile-1', {
        direction: 'I_OWE',
        name: ' Alex ',
        amount: '50',
        accountId: account.id,
        dueDate: '2026-09-01',
      }),
    ).resolves.toMatchObject({ currency: 'EUR', accountId: account.id });

    expect(tx.financeAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: account.id, profileId: 'profile-1', archivedAt: null },
      }),
    );
    expect(tx.financeDebt.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          profileId: 'profile-1',
          currency: 'EUR',
          name: 'Alex',
        }),
      }),
    );
    expect(ledger.createTransactionInTransaction).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      expect.objectContaining({
        type: 'INCOME',
        amount: '50',
        economicAmount: '0',
      }),
      'MINI_APP',
      undefined,
      writeContext,
      expect.objectContaining({ purpose: 'PASS_THROUGH' }),
    );
    expect(tx.financeDebt.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'debt-1' },
        data: { originTransactionId: 'debt-transaction' },
      }),
    );
    expect(delivery.enqueueInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ financeDebtId: 'debt-1' }),
    );
    expect(delivery.notify).toHaveBeenCalledWith(row.dueAt);
    expect(delivery.reschedule).not.toHaveBeenCalled();
  });

  it('creates an obligation without changing the account when no cash moved', async () => {
    const row = debtRow();
    const tx = {
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue(obligationProfile()),
      },
      financeAccount: { findFirst: jest.fn().mockResolvedValue(account) },
      financeDebt: {
        create: jest.fn().mockResolvedValue(row),
        update: jest.fn(),
      },
    };
    const prisma = {
      financeAccount: { findFirst: jest.fn().mockResolvedValue(account) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const ledger = {
      profileContext: jest.fn(),
      prepareTransactionRateSource: jest.fn(),
      createTransactionInTransaction: jest.fn(),
    };
    const delivery = {
      enqueueInTransaction: jest
        .fn()
        .mockResolvedValue({ scheduledAt: row.dueAt }),
      notify: jest.fn(),
    };
    const presentation = {
      debtDue: jest.fn().mockReturnValue({ text: 'Due' }),
    };
    const service = new FinanceDebtService(
      prisma as never,
      ledger as never,
      delivery as never,
      presentation as never,
    );

    await expect(
      service.create('profile-1', {
        direction: 'I_OWE',
        name: 'Alex',
        amount: '50',
        accountId: account.id,
        dueDate: '2026-09-01',
        recordTransaction: false,
      }),
    ).resolves.toMatchObject({ originTransactionId: null, amount: '50' });

    expect(tx.financeDebt.create).toHaveBeenCalledTimes(1);
    expect(tx.financeDebt.update).not.toHaveBeenCalled();
    expect(ledger.profileContext).not.toHaveBeenCalled();
    expect(ledger.prepareTransactionRateSource).not.toHaveBeenCalled();
    expect(ledger.createTransactionInTransaction).not.toHaveBeenCalled();
    expect(delivery.enqueueInTransaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ amount: '60' }, 'amount'],
    [{ direction: 'OWED_TO_ME' }, 'direction'],
    [{ accountId: 'other-account' }, 'account'],
  ])('rejects a linked growth debt change: %s', async (change) => {
    const tx = {
      financeDebt: { findFirst: jest.fn().mockResolvedValue(debtRow({ growths: [{ id: 'growth' }] })), updateMany: jest.fn() },
      financeProfile: { findUnique: jest.fn().mockResolvedValue(obligationProfile()) },
      financeAccount: { findFirst: jest.fn().mockResolvedValue({ id: change.accountId || account.id, currency: 'EUR' }) },
    };
    const service = new FinanceDebtService({ $transaction: (fn: any) => fn(tx) } as never, {} as never, {} as never, {} as never);
    await expect(service.update('profile-1', 'debt-1', { ...inputDebt(), ...change } as any)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.financeDebt.updateMany).not.toHaveBeenCalled();
  });

  it('preserves debt growth when the debt has settlement history', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      financeDebt: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'debt-1',
          settlementReceipts: [{ id: 'settlement' }],
          growths: [{ transactionId: 'growth-expense' }],
        }),
        deleteMany: jest.fn(),
      },
    };
    const service = new FinanceDebtService({ $transaction: (fn: any) => fn(tx) } as never, {} as never, {} as never, {} as never);
    await expect(service.remove('profile-1', 'debt-1')).rejects.toBeInstanceOf(ConflictException);
    expect(tx.financeDebt.deleteMany).not.toHaveBeenCalled();
  });

  it('performs zero writes and creates no delivery for a no-op edit', async () => {
    const existing = debtRow();
    const tx = {
      financeDebt: {
        findFirst: jest.fn().mockResolvedValue(existing),
        updateMany: jest.fn(),
      },
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue(obligationProfile()),
      },
      financeAccount: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: account.id, currency: 'EUR' }),
      },
    };
    const prisma = {
      financeAccount: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const delivery = {
      enqueueInTransaction: jest.fn(),
      cancelPendingInTransaction: jest.fn(),
      notify: jest.fn(),
      reschedule: jest.fn(),
    };
    const service = new FinanceDebtService(
      prisma as never,
      {} as never,
      delivery as never,
      {} as never,
    );

    await service.update('profile-1', 'debt-1', {
      direction: 'I_OWE',
      name: 'Alex',
      amount: '50.00',
      accountId: account.id,
      dueDate: '2026-09-01',
      note: null,
    });

    expect(tx.financeDebt.updateMany).not.toHaveBeenCalled();
    expect(delivery.cancelPendingInTransaction).not.toHaveBeenCalled();
    expect(delivery.notify).not.toHaveBeenCalled();
    expect(delivery.reschedule).not.toHaveBeenCalled();
  });

  it('replaces the due delivery when a debt date really changes', async () => {
    const existing = debtRow();
    const changed = debtRow({
      dueAt: new Date('2026-09-15T00:00:00.000Z'),
      version: 2,
    });
    const tx = {
      financeDebt: {
        findFirst: jest.fn().mockResolvedValue(existing),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(changed),
      },
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue(obligationProfile()),
      },
      financeAccount: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: account.id, currency: 'EUR' }),
      },
    };
    const prisma = { $transaction: jest.fn((callback) => callback(tx)) };
    const delivery = {
      enqueueInTransaction: jest
        .fn()
        .mockResolvedValue({ scheduledAt: changed.dueAt }),
      cancelPendingInTransaction: jest.fn().mockResolvedValue(1),
      notify: jest.fn(),
      reschedule: jest.fn().mockResolvedValue(undefined),
    };
    const presentation = {
      debtDue: jest.fn().mockReturnValue({ text: 'Due' }),
    };
    const service = new FinanceDebtService(
      prisma as never,
      {} as never,
      delivery as never,
      presentation as never,
    );

    await service.update('profile-1', 'debt-1', {
      ...inputDebt(),
      dueDate: '2026-09-15',
    });

    expect(delivery.cancelPendingInTransaction).toHaveBeenCalledWith(tx, {
      financeDebtId: 'debt-1',
    });
    expect(delivery.enqueueInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        scheduledAt: changed.dueAt,
        idempotencyKey: 'finance-debt:debt-1:2:2026-09-15T00:00:00.000Z',
      }),
    );
    expect(delivery.reschedule).toHaveBeenCalledWith();
    expect(delivery.notify).toHaveBeenCalledWith(changed.dueAt);
  });

  it('updates a linked cash transaction in the same debt edit transaction', async () => {
    const existing = debtRow({ amount: new Prisma.Decimal(1500), originTransactionId: 'origin-1' });
    const changed = debtRow({ amount: new Prisma.Decimal(2000), originTransactionId: 'origin-1', version: 2 });
    const tx = {
      financeDebt: {
        findFirst: jest.fn().mockResolvedValue(existing),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(changed),
      },
      financeProfile: { findUnique: jest.fn().mockResolvedValue(obligationProfile()) },
      financeAccount: { findFirst: jest.fn().mockResolvedValue({ id: account.id, currency: 'EUR' }) },
    };
    const prisma = { $transaction: jest.fn((callback) => callback(tx)) };
    const ledger = { syncDebtOriginInTransaction: jest.fn().mockResolvedValue(undefined) };
    const delivery = {
      enqueueInTransaction: jest.fn().mockResolvedValue({ scheduledAt: changed.dueAt }),
      cancelPendingInTransaction: jest.fn().mockResolvedValue(1),
      notify: jest.fn(), reschedule: jest.fn().mockResolvedValue(undefined),
    };
    const service = new FinanceDebtService(prisma as never, ledger as never, delivery as never, { debtDue: jest.fn().mockReturnValue({ text: 'Due' }) } as never);
    await service.update('profile-1', 'debt-1', { ...inputDebt(), amount: '2000' });
    expect(ledger.syncDebtOriginInTransaction).toHaveBeenCalledWith(tx, expect.objectContaining({ id: 'profile-1' }), expect.objectContaining({
      transactionId: 'origin-1', previousAmount: new Prisma.Decimal(1500), amount: new Prisma.Decimal(2000),
    }));
    expect(tx.financeDebt.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ amount: new Prisma.Decimal(2000) }),
    }));
  });

  function settlementHarness(overrides: Record<string, unknown> = {}) {
    const open = debtRow(overrides);
    const updated = debtRow({
      ...overrides,
      amount: new Prisma.Decimal(0),
      status: 'SETTLED',
      version: 2,
      settledAt: new Date(),
      settlementTransactionId: 'transaction-1',
    });
    const receipt = {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'receipt-1' }),
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      financeDebt: {
        findFirst: jest.fn().mockResolvedValue(open),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(updated),
      },
      financeDebtSettlementReceipt: receipt,
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue(obligationProfile()),
      },
    };
    const prisma = {
      financeDebt: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ status: 'OPEN', currency: 'EUR' }),
      },
      financeDebtSettlementReceipt: receipt,
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const rates = { resolve: jest.fn() };
    const writeContext = {
      accounts: new Map([[account.id, account]]),
      categories: new Map(),
      rates,
    };
    const ledger = {
      profileContext: jest.fn().mockResolvedValue({
        id: 'profile-1',
        defaultCurrency: 'USD',
        timezone: 'UTC',
        workspaceId: 'workspace-1',
      }),
      prepareTransactionRateSource: jest.fn().mockResolvedValue(rates),
      prepareTransactionWriteContext: jest.fn().mockResolvedValue(writeContext),
      createTransactionInTransaction: jest.fn().mockResolvedValue({
        id: 'transaction-1',
        occurredAt: new Date('2026-12-06T00:00:00.000Z'),
      }),
    };
    const delivery = {
      cancelPendingInTransaction: jest.fn().mockResolvedValue(1),
      enqueueInTransaction: jest
        .fn()
        .mockResolvedValue({ scheduledAt: updated.dueAt }),
      notify: jest.fn(),
      reschedule: jest.fn().mockResolvedValue(undefined),
    };
    const presentation = {
      debtDue: jest.fn().mockReturnValue({ text: 'Due' }),
    };
    const service = new FinanceDebtService(
      prisma as never,
      ledger as never,
      delivery as never,
      presentation as never,
    );
    return {
      service,
      prisma,
      tx,
      receipt,
      ledger,
      delivery,
      rates,
      writeContext,
    };
  }

  it.each([
    ['I_OWE', 'EXPENSE', 'DEBT_REPAYMENT'],
    ['OWED_TO_ME', 'INCOME', 'REIMBURSEMENT'],
  ] as const)(
    'settles %s atomically as a balance-only %s, saving an immutable receipt',
    async (direction, type, purpose) => {
      const {
        service,
        prisma,
        tx,
        receipt,
        ledger,
        delivery,
        rates,
        writeContext,
      } = settlementHarness({ direction });
      const result = await service.settle('profile-1', 'debt-1', {
        clientCommandId: 'command-123',
      });
      expect(result).toMatchObject({
        duplicate: false,
        transaction: { id: 'transaction-1', debtSettlementDebtId: 'debt-1' },
      });
      expect(
        ledger.prepareTransactionRateSource.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.$transaction.mock.invocationCallOrder[0]);
      expect(ledger.prepareTransactionWriteContext).toHaveBeenCalledWith(
        tx,
        'profile-1',
        [expect.objectContaining({ accountId: account.id, type })],
        rates,
      );
      expect(ledger.createTransactionInTransaction).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ id: 'profile-1' }),
        expect.objectContaining({ accountId: account.id, type }),
        'MINI_APP',
        undefined,
        writeContext,
        { purpose, suppressMerchantMapping: true },
      );
      expect(receipt.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          profileId: 'profile-1',
          debtId: 'debt-1',
          transactionId: 'transaction-1',
          clientCommandId: 'command-123',
          amount: new Prisma.Decimal(50),
          balanceBefore: new Prisma.Decimal(50),
          balanceAfter: new Prisma.Decimal(0),
          debtVersion: 2,
          response: result,
        }),
      });
      expect(delivery.cancelPendingInTransaction).toHaveBeenCalledWith(tx, {
        financeDebtId: 'debt-1',
      });
      expect(delivery.reschedule).toHaveBeenCalled();
    },
  );

  it('replays the original snapshot before preflight or delivery work and canonicalizes equivalent decimals', async () => {
    const { service, receipt, ledger, delivery, prisma } = settlementHarness();
    const command = { clientCommandId: 'same-command', amount: '50.000' };
    const original = await service.settle('profile-1', 'debt-1', command);
    const data = receipt.create.mock.calls[0][0].data;
    receipt.findUnique.mockResolvedValue({
      requestFingerprint: data.requestFingerprint,
      response: original,
    });
    const replayed = await service.settle('profile-1', 'debt-1', {
      ...command,
      amount: '50',
    });
    expect(replayed).toEqual({ ...original, duplicate: true });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(ledger.createTransactionInTransaction).toHaveBeenCalledTimes(1);
    expect(delivery.reschedule).toHaveBeenCalledTimes(1);
    await expect(
      service.settle('profile-1', 'debt-1', { ...command, amount: '51' }),
    ).rejects.toThrow('Idempotency key was already used');
    await expect(
      service.settle('profile-1', 'another-debt', command),
    ).rejects.toThrow('Idempotency key was already used');
  });

  it('rejects a distinct command for a settled debt without rate or transaction work', async () => {
    const { service, prisma, ledger } = settlementHarness();
    prisma.financeDebt.findFirst.mockResolvedValue({
      status: 'SETTLED',
      currency: 'EUR',
    });
    await expect(
      service.settle('profile-1', 'debt-1', { clientCommandId: 'new-command' }),
    ).rejects.toThrow('Debt is already settled');
    expect(ledger.prepareTransactionRateSource).not.toHaveBeenCalled();
    expect(ledger.createTransactionInTransaction).not.toHaveBeenCalled();
  });

  it('preserves an uncertain command when durable verification is unavailable', async () => {
    const { service, receipt, prisma } = settlementHarness();
    receipt.findUnique
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('database unavailable'));
    prisma.financeDebt.findFirst.mockResolvedValue(null);
    await expect(
      service.settle('profile-1', 'debt-1', { clientCommandId: 'command-123' }),
    ).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({
        code: 'FINANCE_DEBT_SETTLEMENT_OUTCOME_UNKNOWN',
      }),
    });
  });

  it('replaces an existing pending reminder with the remaining amount only on first commit', async () => {
    const { service, tx, receipt, delivery } = settlementHarness();
    const partial = debtRow({ amount: new Prisma.Decimal(20), version: 2 });
    tx.financeDebt.findUniqueOrThrow.mockResolvedValue(partial);
    const command = { clientCommandId: 'partial-command', amount: '30' };
    const result = await service.settle('profile-1', 'debt-1', command);
    expect(result.debt).toMatchObject({
      amount: '20',
      hasSettlementHistory: true,
    });
    expect(delivery.enqueueInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        idempotencyKey: `finance-debt:debt-1:2:${partial.dueAt.toISOString()}`,
      }),
    );
    receipt.findUnique.mockResolvedValue({
      requestFingerprint:
        receipt.create.mock.calls[0][0].data.requestFingerprint,
      response: result,
    });
    await service.settle('profile-1', 'debt-1', command);
    expect(delivery.enqueueInTransaction).toHaveBeenCalledTimes(1);
    expect(delivery.reschedule).toHaveBeenCalledTimes(1);
  });

  it('rejects cross-currency settlement before money movement', async () => {
    const { service, writeContext, ledger, receipt } = settlementHarness();
    writeContext.accounts.set(account.id, { ...account, currency: 'USD' });
    await expect(
      service.settle('profile-1', 'debt-1', {
        clientCommandId: 'cross-currency',
      }),
    ).rejects.toThrow('Settlement account currency must match debt currency');
    expect(ledger.createTransactionInTransaction).not.toHaveBeenCalled();
    expect(receipt.create).not.toHaveBeenCalled();
  });

  it.each(['0', '-1', 'not-a-number', '0.0000000000000000000000000000001'])(
    'rejects invalid amount %s before any read',
    async (amount) => {
      const { service, receipt } = settlementHarness();
      await expect(
        service.settle('profile-1', 'debt-1', {
          clientCommandId: 'command-123',
          amount,
        }),
      ).rejects.toThrow('Settlement amount must be positive and representable');
      expect(receipt.findUnique).not.toHaveBeenCalled();
    },
  );

  it('rejects a missing command id before any read', async () => {
    const { service, receipt } = settlementHarness();
    await expect(
      service.settle('profile-1', 'debt-1', {} as never),
    ).rejects.toThrow('A valid clientCommandId is required');
    expect(receipt.findUnique).not.toHaveBeenCalled();
  });

  it('rejects an account outside the current profile', async () => {
    const tx = {
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue(obligationProfile()),
      },
      financeAccount: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prisma = {
      financeAccount: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    await expect(
      new FinanceDebtService(
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
      ).create('profile-1', inputDebt()),
    ).rejects.toThrow('Finance account not found');
    expect(prisma.financeAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ profileId: 'profile-1' }),
      }),
    );
  });

  it('rejects a whitespace-only debt name before writing a row', async () => {
    const tx = {
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue(obligationProfile()),
      },
      financeAccount: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: account.id, currency: account.currency }),
      },
      financeDebt: { create: jest.fn() },
    };
    const prisma = { $transaction: jest.fn((callback) => callback(tx)) };
    await expect(
      new FinanceDebtService(
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
      ).create('profile-1', { ...inputDebt(), name: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.financeDebt.create).not.toHaveBeenCalled();
  });
});

function inputDebt() {
  return {
    direction: 'I_OWE' as const,
    name: 'Alex',
    amount: '50',
    accountId: account.id,
    dueDate: '2026-09-01',
    note: null,
  };
}
