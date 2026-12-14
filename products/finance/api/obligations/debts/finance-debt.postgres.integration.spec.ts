import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import { TelegramBotDeliveryService } from '@api/domains/telegram/telegram-bots/core/telegram-bot-delivery.service';
import { TelegramBotDeliveryWriterService } from '@api/domains/telegram/telegram-bots/core/telegram-bot-delivery-writer';
import { TelegramBotRuntimeEnvironmentService } from '@api/domains/telegram/telegram-bots/core/telegram-bot-runtime-environment.service';
import { TelegramBotRuntimeExecutionContext } from '@api/domains/telegram/telegram-bots/core/telegram-bot-runtime-execution-context';
import { FinanceDebtService } from './finance-debt.service';
import { FinanceCoreService } from '@consumer-finance/api/catalog/finance-core.service';
import { exportFinanceData } from '@consumer-finance/api/catalog/finance-portability';
import { FinanceLedgerService } from '@consumer-finance/api/ledger/finance-ledger.service';
import { FinanceImportService } from '@consumer-finance/api/portability/finance-import.service';
import { FinanceObligationTelegramPresenter } from '@consumer-finance/bot/finance-obligation-telegram.presenter';

const connectionString = process.env.FINANCE_DEBT_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Debt settlement in isolated PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  beforeAll(() => {
    const url = new URL(connectionString!);
    const scratchDatabase = /^\/finance_debt_qa_[a-zA-Z0-9_]+$/.test(
      url.pathname,
    );
    const ciDatabase =
      process.env.CI === 'true' && url.pathname === '/telegram_system_qa_ci';
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !(scratchDatabase || ciDatabase)
    )
      throw new Error(
        'Debt integration requires a localhost scratch database or the isolated CI database',
      );
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    second = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  const fixtures: Array<Awaited<ReturnType<typeof fixture>>> = [];
  afterEach(async () => {
    for (const { profile, workspace } of fixtures.splice(0)) {
      await db.financeDebtGrowth.deleteMany({
        where: { profileId: profile.id },
      });
      await db.financeDebtSettlementReceipt.deleteMany({
        where: { profileId: profile.id },
      });
      await db.financeDebt.deleteMany({ where: { profileId: profile.id } });
      await db.financeTransaction.deleteMany({
        where: { profileId: profile.id },
      });
      await db.workspace.delete({ where: { id: workspace.id } });
    }
  });

  async function fixture(direction: 'I_OWE' | 'OWED_TO_ME' = 'I_OWE') {
    const marker = randomUUID();
    const workspace = await db.workspace.create({
      data: {
        name: `Synthetic debt QA ${marker}`,
        primaryCurrency: 'USD',
        timezone: 'UTC',
      },
    });
    const bot = await db.telegramBotIntegration.create({
      data: { workspaceId: workspace.id, label: 'Debt QA bot' },
    });
    const user = await db.telegramBotUser.create({
      data: {
        workspaceId: workspace.id,
        botIntegrationId: bot.id,
        telegramUserId: marker,
      },
    });
    const profile = await db.financeProfile.create({
      data: {
        botIntegrationId: bot.id,
        telegramBotUserId: user.id,
        defaultCurrency: 'USD',
        timezone: 'UTC',
      },
    });
    const account = await db.financeAccount.create({
      data: {
        profileId: profile.id,
        name: 'QA account',
        currency: 'USD',
        type: 'CARD',
      },
    });
    const debt = await db.financeDebt.create({
      data: {
        profileId: profile.id,
        accountId: account.id,
        direction,
        name: 'QA debt',
        amount: 1000,
        currency: 'USD',
        dueAt: new Date('2027-01-01'),
        scheduleTimezone: 'UTC',
      },
    });
    const result = { workspace, profile, account, debt };
    fixtures.push(result);
    return result;
  }
  function service(client: PrismaClient) {
    const delivery = {
      cancelPendingInTransaction: jest.fn().mockResolvedValue(0),
      reschedule: jest.fn().mockResolvedValue(undefined),
      enqueueInTransaction: jest.fn(async ({ scheduledAt }: { scheduledAt: Date }) => ({ scheduledAt })),
      notify: jest.fn(),
    };
    const ledger = new FinanceLedgerService(client as never);
    return {
      debts: new FinanceDebtService(
        client as never,
        ledger,
        delivery as never,
        new FinanceObligationTelegramPresenter(),
      ),
      ledger,
      delivery,
    };
  }

  function portability(
    client: PrismaClient,
    rates: { usd: number; gbp: number },
  ) {
    const rateAt = new Date('2026-01-02T00:00:00.000Z');
    const rateSource = {
      async getRateMetadata(_from: string, to: string) {
        return {
          available: true,
          rate: to === 'USD' ? rates.usd : rates.gbp,
          rateAt,
          stale: false,
        };
      },
    };
    const conversion = {
      async prepareRateSource() {
        return rateSource;
      },
      async prepareHistoricalRateSources(_workspaceId: string, dates: Date[]) {
        return new Map(dates.map((date) => [date.toISOString(), rateSource]));
      },
    };
    const historicalRates = {
      ensureCurrentRates: jest.fn(),
      ensureRates: jest.fn(),
    };
    // Synthetic profiles have no Telegram chat or active bot runtime.
    const deliveryRuntime = new TelegramBotDeliveryService(
      client as never,
      undefined as never,
      undefined as never,
      new TelegramBotRuntimeEnvironmentService(),
      new TelegramBotRuntimeExecutionContext(),
      undefined as never,
    );
    const delivery = new TelegramBotDeliveryWriterService(deliveryRuntime);
    const presentation = new FinanceObligationTelegramPresenter();
    const ledger = new FinanceLedgerService(
      client as never,
      conversion as never,
    );
    return {
      importer: new FinanceImportService(
        client as never,
        conversion as never,
        historicalRates as never,
        delivery,
        presentation,
      ),
      debts: new FinanceDebtService(
        client as never,
        ledger,
        delivery,
        presentation,
      ),
    };
  }

  async function assertState(
    profileId: string,
    debtId: string,
    balance: string,
    count: number,
  ) {
    const debt = await db.financeDebt.findUniqueOrThrow({
      where: { id: debtId },
    });
    expect(debt.amount.toString()).toBe(balance);
    expect(
      await db.financeTransaction.count({
        where: { profileId, deletedAt: null },
      }),
    ).toBe(count);
    expect(
      await db.financeDebtSettlementReceipt.count({ where: { profileId } }),
    ).toBe(count);
    return debt;
  }

  function readBarrier(total = 2) {
    let arrived = 0;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    return (client: PrismaClient) =>
      client.$extends({
        query: {
          financeDebt: {
            async findFirst({ args, query }) {
              const result = await query(args);
              if (args.select?.version) {
                if (++arrived === total) release();
                await ready;
              }
              return result;
            },
          },
        },
      }) as unknown as PrismaClient;
  }

  it('retries a lost partial response, permits intentional identical installments, and preserves the original snapshot after full settlement', async () => {
    const { profile, debt } = await fixture();
    const { debts, delivery } = service(db);
    const command = { clientCommandId: randomUUID(), amount: '300.00' };
    // Simulate a successful commit whose HTTP response is lost.
    const original = await debts.settle(profile.id, debt.id, command);
    expect(original).toMatchObject({
      duplicate: false,
      debt: { amount: '700', status: 'OPEN', hasSettlementHistory: true },
      transaction: {
        amount: '300',
        economicAmount: '0',
        purpose: 'DEBT_REPAYMENT',
        type: 'EXPENSE',
        debtSettlementDebtId: debt.id,
      },
    });
    const retried = await service(second).debts.settle(profile.id, debt.id, {
      ...command,
      amount: '300',
    });
    expect(retried).toEqual({ ...original, duplicate: true });
    await assertState(profile.id, debt.id, '700', 1);
    expect(delivery.reschedule).toHaveBeenCalledTimes(1);
    await expect(
      debts.settle(profile.id, debt.id, { ...command, amount: '301' }),
    ).rejects.toBeInstanceOf(ConflictException);

    await debts.settle(profile.id, debt.id, {
      ...command,
      clientCommandId: randomUUID(),
    });
    await assertState(profile.id, debt.id, '400', 2);
    const finalCommand = { clientCommandId: randomUUID() };
    const final = await debts.settle(profile.id, debt.id, finalCommand);
    expect(final.debt).toMatchObject({
      status: 'SETTLED',
      amount: '0',
      settlementTransactionId: final.transaction.id,
    });
    expect(final.transaction.amount).toBe('400');
    await assertState(profile.id, debt.id, '0', 3);
    expect(
      await service(second).debts.settle(profile.id, debt.id, finalCommand),
    ).toEqual({ ...final, duplicate: true });
    expect(
      await service(second).debts.settle(profile.id, debt.id, command),
    ).toEqual({ ...original, duplicate: true });

    const receipt = await db.financeDebtSettlementReceipt.findUniqueOrThrow({
      where: {
        profileId_clientCommandId: {
          profileId: profile.id,
          clientCommandId: command.clientCommandId,
        },
      },
    });
    expect([
      receipt.amount.toString(),
      receipt.balanceBefore.toString(),
      receipt.balanceAfter.toString(),
    ]).toEqual(['300', '1000', '700']);
    expect(receipt.transactionId).toBe(original.transaction.id);
    expect(receipt.debtVersion).toBe(2);
    expect(
      (await db.financeDebtSettlementReceipt.findMany({
        where: { debtId: debt.id },
        orderBy: { debtVersion: 'asc' },
        select: { debtVersion: true },
      })).map((row) => row.debtVersion),
    ).toEqual([2, 3, 4]);
    expect(receipt.response).toEqual(original);
  });

  it('preserves overpayment and receivable direction without negative debt or economic double counting', async () => {
    const { profile, debt } = await fixture('OWED_TO_ME');
    const result = await service(db).debts.settle(profile.id, debt.id, {
      clientCommandId: randomUUID(),
      amount: '1050',
      settlementDate: '2026-12-06',
    });
    expect(result.debt).toMatchObject({ amount: '0', status: 'SETTLED' });
    expect(result.transaction).toMatchObject({
      type: 'INCOME',
      purpose: 'REIMBURSEMENT',
      amount: '1050',
      economicAmount: '0',
      occurredAt: '2026-12-06T00:00:00.000Z',
    });
    await assertState(profile.id, debt.id, '0', 1);
  });

  it('resolves an actual same-command, same-version race to exactly one commit and one durable replay', async () => {
    const { profile, debt } = await fixture();
    const barrier = readBarrier();
    const first = service(barrier(db));
    const other = service(barrier(second));
    const command = { clientCommandId: randomUUID(), amount: '300' };
    const results = await Promise.all([
      first.debts.settle(profile.id, debt.id, command),
      other.debts.settle(profile.id, debt.id, command),
    ]);
    expect(results.map((row) => row.duplicate).sort()).toEqual([false, true]);
    expect(results[0].transaction.id).toBe(results[1].transaction.id);
    expect(
      first.delivery.reschedule.mock.calls.length +
        other.delivery.reschedule.mock.calls.length,
    ).toBe(1);
    await assertState(profile.id, debt.id, '700', 1);
  });

  it('rolls back a concurrent unique command collision on different debts', async () => {
    const { profile, debt, account } = await fixture();
    const otherDebt = await db.financeDebt.create({
      data: {
        profileId: profile.id,
        accountId: account.id,
        direction: 'I_OWE',
        name: 'Another debt',
        amount: 1000,
        currency: 'USD',
        dueAt: new Date('2027-01-01'),
        scheduleTimezone: 'UTC',
      },
    });
    const barrier = readBarrier();
    const command = { clientCommandId: randomUUID(), amount: '300' };
    const results = await Promise.allSettled([
      service(barrier(db)).debts.settle(profile.id, debt.id, command),
      service(barrier(second)).debts.settle(profile.id, otherDebt.id, command),
    ]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((row) => row.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(
      ConflictException,
    );
    const rows = await db.financeDebt.findMany({
      where: { profileId: profile.id },
    });
    expect(rows.map((row) => row.amount.toString()).sort()).toEqual([
      '1000',
      '700',
    ]);
    expect(
      await db.financeTransaction.count({ where: { profileId: profile.id } }),
    ).toBe(1);
    expect(
      await db.financeDebtSettlementReceipt.count({
        where: { profileId: profile.id },
      }),
    ).toBe(1);
  });

  it('permits retry of the uncommitted distinct command after competing CAS writes', async () => {
    const { profile, debt } = await fixture();
    const barrier = readBarrier();
    const commands = [randomUUID(), randomUUID()].map((clientCommandId) => ({
      clientCommandId,
      amount: '300',
    }));
    const results = await Promise.allSettled([
      service(barrier(db)).debts.settle(profile.id, debt.id, commands[0]),
      service(barrier(second)).debts.settle(profile.id, debt.id, commands[1]),
    ]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    const abortedIndex = results.findIndex((row) => row.status === 'rejected');
    expect(abortedIndex).toBeGreaterThanOrEqual(0);
    await assertState(profile.id, debt.id, '700', 1);
    await service(db).debts.settle(profile.id, debt.id, commands[abortedIndex]);
    await assertState(profile.id, debt.id, '400', 2);
  });

  it('rejects foreign profiles, other account currencies, and archived accounts without any write', async () => {
    const { profile, debt } = await fixture();
    const foreign = await fixture();
    const ledger = service(db).debts;
    const command = { clientCommandId: randomUUID(), amount: '300' };
    await expect(
      ledger.settle(foreign.profile.id, debt.id, command),
    ).rejects.toThrow('Finance debt not found');
    await expect(
      ledger.settle(profile.id, debt.id, {
        ...command,
        accountId: foreign.account.id,
      }),
    ).rejects.toThrow('Settlement account must be active');
    const account = await db.financeAccount.create({
      data: {
        profileId: profile.id,
        name: 'Other currency',
        currency: 'EUR',
        type: 'CARD',
      },
    });
    await expect(
      ledger.settle(profile.id, debt.id, { ...command, accountId: account.id }),
    ).rejects.toThrow('Settlement account currency must match debt currency');
    await db.financeAccount.update({
      where: { id: account.id },
      data: { currency: 'USD', archivedAt: new Date() },
    });
    await expect(
      ledger.settle(profile.id, debt.id, { ...command, accountId: account.id }),
    ).rejects.toThrow('Settlement account must be active');
    await assertState(profile.id, debt.id, '1000', 0);

    const original = await ledger.settle(profile.id, debt.id, command);
    // Same ID may legitimately be used by a different profile.
    const foreignResult = await ledger.settle(
      foreign.profile.id,
      foreign.debt.id,
      command,
    );
    expect(foreignResult.transaction.id).not.toBe(original.transaction.id);
    await expect(
      ledger.settle(foreign.profile.id, debt.id, command),
    ).rejects.toBeInstanceOf(ConflictException);
    const receipt = await db.financeDebtSettlementReceipt.findUniqueOrThrow({
      where: {
        profileId_clientCommandId: {
          profileId: profile.id,
          clientCommandId: command.clientCommandId,
        },
      },
    });
    const { id: _id, createdAt: _createdAt, ...data } = receipt;
    await expect(
      db.financeDebtSettlementReceipt.create({
        data: {
          ...data,
          profileId: foreign.profile.id,
          debtVersion: null,
          clientCommandId: randomUUID(),
          response: receipt.response as Prisma.InputJsonValue,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('serializes settlement versus alternate-account currency changes', async () => {
    const { profile, debt } = await fixture();
    const alternate = await db.financeAccount.create({
      data: {
        profileId: profile.id,
        name: 'Alternate account',
        currency: 'USD',
        type: 'CARD',
      },
    });
    let entered!: () => void;
    let release!: () => void;
    const locked = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const settlementClient = db.$extends({
      query: {
        financeAccount: {
          async findMany({ args, query }) {
            const result = await query(args);
            entered();
            await gate;
            return result;
          },
        },
      },
    }) as unknown as PrismaClient;

    const settling = service(settlementClient).debts.settle(
      profile.id,
      debt.id,
      {
        clientCommandId: randomUUID(),
        accountId: alternate.id,
        amount: '300',
      },
    );
    await locked; // settlement has acquired the account allocation lock
    const changing = new FinanceCoreService(second as never).updateAccount(
      profile.id,
      alternate.id,
      { currency: 'EUR' },
    );
    release();
    const [settlementResult, changeResult] = await Promise.allSettled([
      settling,
      changing,
    ]);
    expect(settlementResult.status).toBe('fulfilled');
    expect(
      changeResult.status === 'rejected' && changeResult.reason,
    ).toBeInstanceOf(ConflictException);
    expect(
      (
        await db.financeAccount.findUniqueOrThrow({
          where: { id: alternate.id },
        })
      ).currency,
    ).toBe('USD');
    await assertState(profile.id, debt.id, '700', 1);
  });

  it('rejects settlement if alternate-account archive wins the shared lock', async () => {
    const { profile, debt } = await fixture();
    const alternate = await db.financeAccount.create({
      data: {
        profileId: profile.id,
        name: 'Alternate account',
        currency: 'USD',
        type: 'CARD',
      },
    });
    let entered!: () => void;
    let release!: () => void;
    const locked = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const archiveClient = db.$extends({
      query: {
        financeAccount: {
          async findFirst({ args, query }) {
            const result = await query(args);
            entered();
            await gate;
            return result;
          },
        },
      },
    }) as unknown as PrismaClient;
    const archiving = new FinanceCoreService(
      archiveClient as never,
    ).archiveAccount(profile.id, alternate.id);
    await locked; // archive has acquired the account allocation lock
    const settling = service(second).debts.settle(profile.id, debt.id, {
      clientCommandId: randomUUID(),
      accountId: alternate.id,
      amount: '300',
    });
    release();
    const [archiveResult, settlementResult] = await Promise.allSettled([
      archiving,
      settling,
    ]);
    expect(archiveResult.status).toBe('fulfilled');
    expect(
      settlementResult.status === 'rejected' && settlementResult.reason.message,
    ).toBe('Settlement account must be active');
    expect(
      (
        await db.financeAccount.findUniqueOrThrow({
          where: { id: alternate.id },
        })
      ).archivedAt,
    ).not.toBeNull();
    await assertState(profile.id, debt.id, '1000', 0);
  });

  it('rolls back money, debt and receipt on failure inside the transaction; retries safe after a lost postcommit response', async () => {
    const { profile, debt } = await fixture();
    const { debts, delivery } = service(db);
    const command = { clientCommandId: randomUUID(), amount: '300' };
    delivery.cancelPendingInTransaction.mockRejectedValueOnce(
      new Error('Cancellation write failed'),
    );
    await expect(debts.settle(profile.id, debt.id, command)).rejects.toThrow(
      'Cancellation write failed',
    );
    await assertState(profile.id, debt.id, '1000', 0);

    delivery.reschedule.mockRejectedValueOnce(
      new Error('Response not received'),
    );
    await expect(debts.settle(profile.id, debt.id, command)).rejects.toThrow(
      'Response not received',
    );
    await assertState(profile.id, debt.id, '700', 1);
    const replay = await debts.settle(profile.id, debt.id, command);
    expect(replay).toMatchObject({ duplicate: true, debt: { amount: '700' } });
    expect(delivery.reschedule).toHaveBeenCalledTimes(1);
    await assertState(profile.id, debt.id, '700', 1);
  });

  it('protects partial settlement cash row and source debt from mutation/deletion', async () => {
    const { profile, account, debt } = await fixture();
    const { debts, ledger } = service(db);
    const partial = await debts.settle(profile.id, debt.id, {
      clientCommandId: randomUUID(),
      amount: '300',
    });
    await expect(debts.remove(profile.id, debt.id)).rejects.toThrow(
      'Debt with settlement history cannot be deleted',
    );
    await expect(
      debts.update(profile.id, debt.id, {
        direction: 'I_OWE',
        name: 'Updated debt',
        amount: '50',
        accountId: account.id,
        dueDate: '2027-01-02',
      }),
    ).rejects.toThrow('Debt with settlement history cannot be edited');
    const context = await ledger.profileContext(profile.id);
    await expect(
      ledger.updateTransaction(context, partial.transaction.id, {
        accountId: account.id,
        amount: '10',
        type: 'EXPENSE',
        occurredAt: '2026-12-06T00:00:00.000Z',
      }),
    ).rejects.toThrow(
      'Generated finance transactions must be changed through their source record',
    );
    await expect(
      ledger.removeTransaction(profile.id, partial.transaction.id),
    ).rejects.toThrow(
      'Generated finance transactions must be changed through their source record',
    );
    await expect(
      db.financeDebt.delete({ where: { id: debt.id } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      db.financeTransaction.delete({ where: { id: partial.transaction.id } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await assertState(profile.id, debt.id, '700', 1);
  });

  it('records a shared expense for a new debtor and a person who already owes, exactly and atomically', async () => {
    const { profile, account, debt } = await fixture('OWED_TO_ME');
    const { debts } = service(db);
    const input = {
      accountId: account.id,
      occurredAt: '2026-01-02T12:00:00.000Z',
    };
    // 1000 - (333.33 + 333.33) is 333.34000000000003 in binary floats; an
    // older cached form still sends that value as the own share.
    const expense = await debts.createSharedExpense(profile.id, {
      ...input,
      amount: '1000',
      ownShare: String(1000 - (333.33 + 333.33)),
      participants: [
        { name: 'New debtor', amount: '333.33', dueDate: '2027-01-01' },
        { debtId: debt.id, name: 'QA debt', amount: '333.33', dueDate: '2027-01-01' },
      ],
    });
    expect(expense.transaction).toMatchObject({
      amount: '1000',
      economicAmount: '333.34',
      purpose: 'ORDINARY',
      debtGrowths: [{ debtId: debt.id, name: 'QA debt', amount: '333.33' }],
    });
    const balances = async () =>
      (
        await db.financeDebt.findMany({
          where: { profileId: profile.id },
          orderBy: [{ amount: 'asc' }, { name: 'asc' }],
        })
      ).map((row) => [
        row.name,
        row.amount.toString(),
        row.originTransactionId,
      ]);
    const recorded = [
      ['New debtor', '333.33', expense.transaction.id],
      ['QA debt', '1333.33', null],
    ];
    expect(await balances()).toEqual(recorded);
    expect(debt.originTransactionId).toBeNull();
    await expect(debts.createSharedExpense(profile.id, {
      ...input,
      amount: '100',
      participants: [{ debtId: randomUUID(), name: 'Missing', amount: '20', dueDate: '2027-01-01' }],
    })).rejects.toMatchObject({ status: 404 });

    // A split above the payment, a zero share and a zero debt write nothing.
    await expect(
      debts.createSharedExpense(profile.id, {
        ...input,
        amount: '100',
        participants: [
          { name: 'A', amount: '60', dueDate: '2027-01-01' },
          { name: 'B', amount: '40.01', dueDate: '2027-01-01' },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      debts.createSharedExpense(profile.id, {
        ...input,
        amount: '100',
        participants: [{ name: 'A', amount: '0', dueDate: '2027-01-01' }],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      debts.create(profile.id, {
        direction: 'OWED_TO_ME',
        name: 'Zero',
        amount: '0',
        accountId: account.id,
        recordTransaction: false,
        dueDate: '2027-01-01',
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(await balances()).toEqual(recorded);
    expect(
      await db.financeTransaction.count({ where: { profileId: profile.id } }),
    ).toBe(1);
  });

  it('credits and removes reimbursement balances together with a shared expense', async () => {
    const { profile, account, debt } = await fixture('OWED_TO_ME');
    const foreign = await fixture();
    const cash = await db.financeAccount.create({ data: {
      profileId: profile.id, name: 'Cash', currency: 'USD', type: 'CASH',
    } });
    const { debts, ledger } = service(db);
    const input = {
      accountId: account.id, amount: '120', occurredAt: '2026-09-12T12:00:00.000Z',
      description: `QA ${randomUUID()}`, participants: [
        { name: 'One', amount: '35', dueDate: '2027-01-01', refund: { accountId: cash.id, amount: '30' } },
        { name: debt.name, debtId: debt.id, amount: '10', dueDate: '2027-01-01' },
      ],
    };
    await expect(debts.createSharedExpense(profile.id, { ...input, participants: [{
      ...input.participants[0], refund: { accountId: foreign.account.id, amount: '30' },
    }] })).rejects.toMatchObject({ status: 404 });
    await db.financeAccount.update({ where: { id: cash.id }, data: { archivedAt: new Date() } });
    await expect(debts.createSharedExpense(profile.id, input)).rejects.toMatchObject({ status: 404 });
    await db.financeAccount.update({ where: { id: cash.id }, data: { archivedAt: null } });
    const { transaction } = await debts.createSharedExpense(profile.id, input);
    const receipt = transaction.refunds![0];
    expect(await ledger.account(profile.id, cash.id)).toMatchObject({ balance: '30' });
    expect(await ledger.account(profile.id, account.id)).toMatchObject({ balance: '-120' });
    expect(await ledger.detail(profile.id, transaction.id)).toMatchObject({
      amount: '120', economicAmount: '75', refunds: [{ ...receipt, accountName: 'Cash' }],
      sharedParticipants: expect.arrayContaining([
        expect.objectContaining({ name: 'One', amount: '35', dueDate: '2027-01-01', refund: { accountId: cash.id, amount: '30' } }),
        { name: debt.name, debtId: debt.id, amount: '10' },
      ]),
    });
    await expect(ledger.removeTransaction(profile.id, receipt.id)).rejects.toBeInstanceOf(ConflictException);
    const updated = {
      ...input, participants: [
        { ...input.participants[0], refund: { accountId: account.id, amount: '25' } },
        input.participants[1],
      ],
    };
    await expect(debts.createSharedExpense(profile.id, {
      ...updated, categoryId: randomUUID(),
    }, transaction.id)).rejects.toMatchObject({ status: 404 });
    expect(await ledger.account(profile.id, cash.id)).toMatchObject({ balance: '30' });
    for (let attempt = 0; attempt < 2; attempt++) {
      await debts.createSharedExpense(profile.id, updated, transaction.id);
      expect(await ledger.account(profile.id, cash.id)).toMatchObject({ balance: '0' });
      expect(await ledger.account(profile.id, account.id)).toMatchObject({ balance: '-95' });
      expect(await ledger.detail(profile.id, transaction.id)).toMatchObject({
        economicAmount: '75', refunds: [{ accountId: account.id, amount: '25' }],
      });
      expect(await db.financeTransaction.count({ where: { profileId: profile.id } })).toBe(2);
    }
    await debts.removeSharedExpenseTransaction(profile.id, transaction.id);
    await debts.removeSharedExpenseTransaction(profile.id, transaction.id);
    expect(await db.financeTransaction.count({ where: { profileId: profile.id } })).toBe(0);
    expect(await ledger.account(profile.id, account.id)).toMatchObject({ balance: '0' });
    expect(await ledger.account(profile.id, cash.id)).toMatchObject({ balance: '0' });
    expect(await db.financeDebt.findMany({ where: { profileId: profile.id } })).toMatchObject([
      { id: debt.id, amount: new Prisma.Decimal(1000) },
    ]);
  });

  it('keeps the overdue debt address and does not enqueue a new reminder on repeated expense edits', async () => {
    const { profile, account, debt } = await fixture('OWED_TO_ME');
    await db.telegramBotUser.update({
      where: { id: profile.telegramBotUserId }, data: { telegramChatId: '12345' },
    });
    await db.financeDebt.update({ where: { id: debt.id }, data: { dueAt: new Date('2020-01-01') } });
    const { debts, delivery, ledger } = service(db);
    const input = {
      accountId: account.id, amount: '120', occurredAt: '2026-09-12T12:00:00.000Z',
      description: `QA ${randomUUID()}`,
      participants: [
        { name: 'Ana', amount: '35', dueDate: '2020-01-01', refund: { accountId: account.id, amount: '30' } },
        { name: debt.name, debtId: debt.id, amount: '10' },
      ],
    };
    const created = await debts.createSharedExpense(profile.id, input);
    const existing = created.debts.find(item => item.originTransactionId === created.transaction.id)!;
    expect(delivery.enqueueInTransaction).toHaveBeenCalledTimes(2);
    delivery.enqueueInTransaction.mockClear();
    const edited = { ...input, description: `QA ${randomUUID()}`, participants: [
      { ...input.participants[0], name: 'Anna', originatedDebtId: existing.id }, input.participants[1],
    ] };
    for (let attempt = 0; attempt < 2; attempt++)
      await debts.createSharedExpense(profile.id, edited, created.transaction.id);
    expect(delivery.enqueueInTransaction).not.toHaveBeenCalled();
    expect(await db.financeDebt.findUnique({ where: { id: existing.id } })).toMatchObject({
      name: 'Anna', amount: new Prisma.Decimal(5), originTransactionId: created.transaction.id,
    });
    expect(await ledger.account(profile.id, account.id)).toMatchObject({ balance: '-90' });
  });

  it.each(['originated', 'grown', 'expense'] as const)(
    'keeps a shared expense and its allocation consistent through %s removal',
    async (removal) => {
      const { profile, account, debt } = await fixture('OWED_TO_ME');
      const { debts, ledger } = service(db);
      if (removal === 'expense')
        await debts.settle(profile.id, debt.id, { clientCommandId: randomUUID(), amount: '300' });
      const { transaction, debts: [participant] } = await debts.createSharedExpense(profile.id, {
        accountId: account.id,
        amount: '100',
        occurredAt: '2026-01-02T12:00:00.000Z',
        participants: [
          ...(removal === 'expense' ? [] : [{ name: 'Participant', amount: '30', dueDate: '2027-01-01' }]),
          { debtId: debt.id, name: debt.name, amount: '20', dueDate: '2027-01-01' },
        ],
      });
      await expect(ledger.detail(profile.id, transaction.id)).resolves.toMatchObject({
        debtGrowths: [{ debtId: debt.id, name: debt.name, amount: '20' }],
        economicAmount: removal === 'expense' ? '80' : '50',
      });
      if (removal === 'originated') {
        await expect(ledger.detail(profile.id, transaction.id)).resolves.toMatchObject({
          originatedDebtId: participant.id,
        });
        await expect(debts.removeSharedExpense(profile.id, debt.id, transaction.id))
          .rejects.toBeInstanceOf(ConflictException);
        const remaining = await db.financeDebt.findUniqueOrThrow({ where: { id: debt.id } });
        expect(remaining.amount.toString()).toBe('1020');
      }

      await expect(ledger.removeTransaction(profile.id, transaction.id)).rejects.toBeInstanceOf(ConflictException);
      if (removal === 'expense') {
        const context = await ledger.profileContext(profile.id);
        await expect(ledger.updateTransaction(context, transaction.id, {
          accountId: account.id,
          amount: '100',
          type: 'EXPENSE',
          occurredAt: '2026-01-02T12:00:00.000Z',
        })).rejects.toBeInstanceOf(ConflictException);
        await expect(debts.removeSharedExpense(randomUUID(), debt.id, transaction.id))
          .rejects.toMatchObject({ status: 404 });
      }
      const remove = removal === 'expense'
        ? debts.removeSharedExpense(profile.id, debt.id, transaction.id)
        : debts.remove(profile.id, removal === 'originated' ? participant.id : debt.id);
      await expect(remove).resolves.toEqual({ deleted: true });
      expect(await db.financeDebtGrowth.count({ where: { profileId: profile.id } })).toBe(0);
      const payment = await db.financeTransaction.findUnique({ where: { id: transaction.id } });
      if (removal !== 'grown') {
        expect(payment).toBeNull();
        const remaining = await db.financeDebt.findUniqueOrThrow({ where: { id: debt.id } });
        expect(remaining.amount.toString()).toBe(removal === 'expense' ? '700' : '1000');
      } else {
        expect(payment?.amount.toString()).toBe('100');
        expect(payment?.economicAmount.toString()).toBe('70');
        expect(payment?.economicAmountInValuationCurrency?.toString()).toBe('70');
        expect(await db.financeDebt.count({ where: { id: participant.id } })).toBe(1);
      }
    },
  );

  it('round-trips an expense, a foreign cash refund and its remaining debt', async () => {
    const source = await fixture();
    const target = await fixture();
    const { importer, debts } = portability(db, { usd: 1, gbp: 4 });
    const { ledger } = service(db);
    await db.financeAccount.update({ where: { id: source.account.id }, data: { currency: 'PLN' } });
    const cash = await db.financeAccount.create({
      data: { profileId: source.profile.id, name: 'Euro cash', currency: 'EUR', type: 'CASH' },
    });
    const { transaction } = await debts.createSharedExpense(source.profile.id, {
      accountId: source.account.id, amount: '120', occurredAt: '2026-01-02T12:00:00.000Z',
      description: `QA ${randomUUID()}`,
      participants: [{ name: 'Ana', amount: '31', dueDate: '2027-01-01', refund: { accountId: cash.id, amount: '7.5' } }],
    });
    const document = await exportFinanceData(db as never, source.profile.id);
    const corrupted = structuredClone(document);
    corrupted.data.transactions!.find((item) => item.refund)!.refund!.expenseRef = randomUUID();
    await expect(importer.import(target.profile.id, corrupted, () => undefined, new AbortController().signal))
      .rejects.toMatchObject({ status: 400 });
    await importer.import(target.profile.id, document, () => undefined, new AbortController().signal);
    const imported = await db.financeTransaction.findFirstOrThrow({
      where: { profileId: target.profile.id, description: transaction.description, type: 'EXPENSE' },
    });
    const detail = await ledger.detail(target.profile.id, imported.id);
    expect(detail).toMatchObject({
      amount: '120', economicAmount: '89',
      sharedParticipants: [{ name: 'Ana', amount: '31', refund: { amount: '7.5' } }],
      refunds: [{ currency: 'EUR', accountName: 'Euro cash', amount: '7.5', amountInExpenseCurrency: '30' }],
    });
    const refundAccount = detail.refunds![0].accountId;
    expect(await ledger.account(target.profile.id, refundAccount)).toMatchObject({ balance: '7.5' });
    await debts.removeSharedExpenseTransaction(target.profile.id, imported.id);
    expect(await ledger.account(target.profile.id, refundAccount)).toMatchObject({ balance: '0' });
  });

  it.each(['active', 'reversed', 'removed-before-receipt'])('handles %s growth through removal and portability', async (state) => {
    const source = await fixture('OWED_TO_ME');
    const target = await fixture();
    const service = portability(db, { usd: 1, gbp: 1 });
    const reversed = state === 'reversed';
    await service.debts.settle(source.profile.id, source.debt.id, {
      clientCommandId: randomUUID(),
      amount: '300',
    });
    const expense = await service.debts.createSharedExpense(source.profile.id, {
      accountId: source.account.id,
      amount: '20',
      ownShare: '9',
      occurredAt: '2026-01-02T12:00:00.000Z',
      participants: [
        { name: 'Participant', amount: '10', dueDate: '2027-01-01' },
        { name: 'Synthetic growth', amount: '1', dueDate: '2027-01-01' },
      ],
    });
    await db.financeDebt.delete({ where: { id: expense.debts[1].id } });
    await db.financeDebt.update({
      where: { id: source.debt.id },
      data: { amount: { increment: 1 }, version: { increment: 1 } },
    });
    await db.financeDebtGrowth.create({
      data: {
        profileId: source.profile.id,
        debtId: source.debt.id,
        transactionId: expense.transaction.id,
        amount: '1',
        debtVersion: 3,
      },
    });
    if (state === 'removed-before-receipt') {
      await service.debts.remove(source.profile.id, expense.debts[0].id);
      await assertState(source.profile.id, source.debt.id, '700', 1);
      expect(await db.financeDebtGrowth.count({ where: { debtId: source.debt.id } })).toBe(0);
      return;
    }
    await service.debts.settle(source.profile.id, source.debt.id, {
      clientCommandId: randomUUID(),
      amount: '200',
    });
    if (reversed) {
      await service.debts.remove(source.profile.id, expense.debts[0].id);
      expect(await db.financeTransaction.findUnique({ where: { id: expense.transaction.id } })).toBeNull();
    }
    const document = await exportFinanceData(db as never, source.profile.id);
    if (document.version !== 2) throw new Error('Expected v2');
    expect(document.data.debtGrowths).toEqual([
      expect.objectContaining({
        debtRef: source.debt.id,
        transactionRef: reversed ? null : expense.transaction.id,
        amount: '1',
        debtVersion: 3,
        ...(reversed ? { reversedDebtVersion: 5 } : {}),
      }),
    ]);
    const payload = { ...document, mode: 'REPLACE' as const };
    const invalid = structuredClone(payload);
    invalid.data.debtGrowths![0].debtRef = target.debt.id;
    await expect(
      service.importer.import(
        target.profile.id,
        invalid,
        () => undefined,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      await db.financeDebt.findUnique({ where: { id: target.debt.id } }),
    ).not.toBeNull();
    const result = await service.importer.import(
      target.profile.id,
      payload,
      () => undefined,
      new AbortController().signal,
    );
    const imported = await db.financeDebtGrowth.findFirstOrThrow({
      where: { profileId: target.profile.id },
      include: { debt: true, transaction: true },
    });
    expect(imported.amount.toString()).toBe('1');
    expect(imported.debtVersion).toBe(3);
    expect(imported.debt.amount.toString()).toBe(reversed ? '500' : '501');
    await expect(db.financeDebtSettlementReceipt.findMany({
      where: { debtId: imported.debtId, profileId: target.profile.id },
      orderBy: { debtVersion: 'asc' },
      select: { debtVersion: true },
    })).resolves.toEqual([{ debtVersion: 2 }, { debtVersion: 4 }]);
    expect(imported.debtId).not.toBe(source.debt.id);
    expect(imported.transactionId).not.toBe(expense.transaction.id);
    expect(imported.debt.profileId).toBe(target.profile.id);
    expect(imported.transaction?.profileId).toBe(reversed ? undefined : target.profile.id);
    expect(imported.reversedDebtVersion).toBe(reversed ? 5 : null);
    await service.importer.rollback(target.profile.id, result.importId);
    expect(
      await db.financeDebtGrowth.count({
        where: { profileId: target.profile.id },
      }),
    ).toBe(0);
    expect(
      await db.financeDebtGrowth.count({
        where: { profileId: source.profile.id },
      }),
    ).toBe(1);
  });

  it('round-trips an originated debt and two settlements across profiles with immutable valuations and duplicate import protection', async () => {
    const source = await fixture();
    const target = await fixture();
    await db.financeProfile.update({
      where: { id: source.profile.id },
      data: { defaultCurrency: 'GBP' },
    });
    await db.financeAccount.update({
      where: { id: source.account.id },
      data: { currency: 'EUR' },
    });
    await db.financeDebt.delete({ where: { id: source.debt.id } });
    const origin = portability(db, { usd: 1.2, gbp: 0.8 });
    const expense = await origin.debts.createSharedExpense(source.profile.id, {
      accountId: source.account.id,
      amount: '1200',
      ownShare: '200',
      occurredAt: '2026-01-02T12:00:00.000Z',
      participants: [
        { name: 'Participant', amount: '1000', dueDate: '2027-01-01' },
      ],
    });
    const [debt] = expense.debts;
    const partialCommand = {
      clientCommandId: randomUUID(),
      amount: '300',
      settlementDate: '2026-01-03',
    };
    const finalCommand = {
      clientCommandId: randomUUID(),
      settlementDate: '2026-01-04',
    };
    const partial = await origin.debts.settle(
      source.profile.id,
      debt.id,
      partialCommand,
    );
    const final = await origin.debts.settle(
      source.profile.id,
      debt.id,
      finalCommand,
    );
    const document = await exportFinanceData(db as never, source.profile.id);
    if (document.version !== 2)
      throw new Error('Expected settlement history in a version 2 export');
    expect(document.data.debts).toEqual([
      expect.objectContaining({
        ref: debt.id,
        originTransactionRef: expense.transaction.id,
        settlementTransactionRef: final.transaction.id,
      }),
    ]);
    expect(document.data.debtSettlementHistory).toEqual([
      expect.objectContaining({
        transactionRef: partial.transaction.id,
        balanceBefore: '1000',
        balanceAfter: '700',
      }),
      expect.objectContaining({
        transactionRef: final.transaction.id,
        balanceBefore: '700',
        balanceAfter: '0',
      }),
    ]);
    expect(JSON.stringify(document)).not.toContain(
      partialCommand.clientCommandId,
    );
    expect(JSON.stringify(document)).not.toContain(
      finalCommand.clientCommandId,
    );

    const targetRates = { usd: 1.1, gbp: 0.7 };
    const local = portability(db, targetRates);
    const remote = portability(second, targetRates);
    const importData = (importer: FinanceImportService, data: unknown) =>
      importer.import(
        target.profile.id,
        data,
        () => undefined,
        new AbortController().signal,
      );
    const malformed = structuredClone(document);
    malformed.data.debtSettlementHistory![0].debtRef = target.debt.id;
    await expect(importData(local.importer, malformed)).rejects.toMatchObject({
      status: 400,
    });
    await assertState(target.profile.id, target.debt.id, '1000', 0);

    const results = await Promise.all([
      importData(local.importer, document),
      importData(remote.importer, document),
    ]);
    expect(results.map(({ duplicate }) => duplicate).sort()).toEqual([
      false,
      true,
    ]);
    expect(results[0].importId).toBe(results[1].importId);
    expect(results[0].counts).toMatchObject({
      accounts: 1,
      debts: 1,
      transactions: 3,
      debtSettlementHistory: 2,
    });
    expect(
      await db.financeDataImportReceipt.count({
        where: { profileId: target.profile.id },
      }),
    ).toBe(1);
    const imported = await db.financeDebt.findFirstOrThrow({
      where: { profileId: target.profile.id, status: 'SETTLED' },
      include: {
        originTransaction: true,
        settlementReceipts: {
          include: { transaction: true },
          orderBy: { balanceBefore: 'desc' },
        },
      },
    });
    expect(imported.id).not.toBe(debt.id);
    expect(imported.amount.toString()).toBe('0');
    expect(imported.originTransaction).toMatchObject({
      profileId: target.profile.id,
      accountId: imported.accountId,
      type: 'EXPENSE',
    });
    expect(imported.originTransactionId).not.toBe(expense.transaction.id);
    expect(imported.originTransaction?.amount.toString()).toBe('1200');
    expect(imported.originTransaction?.economicAmount.toString()).toBe('200');
    expect(imported.settlementReceipts).toHaveLength(2);
    const [importedPartial, importedFinal] = imported.settlementReceipts;
    expect(imported.settlementTransactionId).toBe(importedFinal.transactionId);
    expect(imported.settlementTransactionId).not.toBe(final.transaction.id);
    expect(importedPartial.transactionId).not.toBe(partial.transaction.id);
    expect(importedPartial.transaction).toMatchObject({
      profileId: target.profile.id,
      accountId: imported.accountId,
      currency: 'EUR',
      type: 'INCOME',
      purpose: 'REIMBURSEMENT',
      valuationCurrency: 'USD',
    });
    expect(
      [
        importedPartial.transaction.amount,
        importedPartial.transaction.economicAmount,
        importedPartial.transaction.amountInDefaultCurrency,
        importedPartial.transaction.exchangeRateToDefault,
        importedPartial.transaction.amountInValuationCurrency,
        importedPartial.transaction.exchangeRateToValuation,
      ].map((value) => value?.toString()),
    ).toEqual(['300', '0', '240', '0.8', '360', '1.2']);
    expect(importedPartial.transaction.valuationRateAt?.toISOString()).toBe(
      '2026-01-02T00:00:00.000Z',
    );
    expect(importedPartial.clientCommandId).not.toBe(
      partialCommand.clientCommandId,
    );
    expect(importedPartial.response).toBeNull();
    expect(
      await db.financeTransaction.count({
        where: { profileId: target.profile.id },
      }),
    ).toBe(3);
  });

  it('restores a committed settlement command across replace and rollback without accepting stale unsaved commands', async () => {
    const { profile, debt } = await fixture();
    const replacement = await fixture();
    const { importer, debts } = portability(db, { usd: 1, gbp: 1 });
    const alternate = await db.financeAccount.create({
      data: {
        profileId: profile.id,
        name: 'Alternate',
        currency: 'USD',
        type: 'CARD',
      },
    });
    const command = {
      clientCommandId: randomUUID(),
      amount: '300',
      accountId: alternate.id,
    };
    const original = await debts.settle(profile.id, debt.id, command);
    const replacementDocument = await exportFinanceData(
      db as never,
      replacement.profile.id,
    );
    const payload = { ...replacementDocument, mode: 'REPLACE' as const };
    const replacementCommand = randomUUID();
    const applied = await importer.import(
      profile.id,
      payload,
      () => undefined,
      new AbortController().signal,
      'backup.json',
      replacementCommand,
    );
    expect(
      await db.financeDebt.findUnique({ where: { id: debt.id } }),
    ).toBeNull();
    expect(
      await db.financeDebtSettlementReceipt.count({
        where: { profileId: profile.id },
      }),
    ).toBe(0);
    await expect(
      importer.rollback(replacement.profile.id, applied.importId),
    ).rejects.toThrow('Finance import not found');

    const newDebt = await db.financeDebt.findFirstOrThrow({
      where: { profileId: profile.id },
    });
    await debts.settle(profile.id, newDebt.id, {
      clientCommandId: randomUUID(),
      amount: '150',
    });
    await expect(
      importer.import(
        profile.id,
        payload,
        () => undefined,
        new AbortController().signal,
        'backup.json',
        replacementCommand,
      ),
    ).resolves.toMatchObject({ importId: applied.importId, duplicate: true });
    await assertState(profile.id, newDebt.id, '850', 1);

    const restored = await importer.rollback(profile.id, applied.importId);
    expect(restored.restoredFromImportId).toBe(applied.importId);
    expect(restored.counts).toMatchObject({
      accounts: 2,
      debts: 1,
      transactions: 1,
      debtSettlementHistory: 1,
    });
    const receipt = await db.financeDebtSettlementReceipt.findUniqueOrThrow({
      where: {
        profileId_clientCommandId: {
          profileId: profile.id,
          clientCommandId: command.clientCommandId,
        },
      },
      include: { debt: true, transaction: true },
    });
    expect(receipt.debtId).not.toBe(debt.id);
    expect(receipt.transactionId).not.toBe(original.transaction.id);
    expect(receipt.transaction.accountId).not.toBe(alternate.id);
    expect(receipt.transaction.accountId).not.toBe(receipt.debt.accountId);
    const replay = await portability(second, { usd: 1, gbp: 1 }).debts.settle(
      profile.id,
      debt.id,
      command,
    );
    expect(replay).toMatchObject({
      duplicate: true,
      debt: {
        id: receipt.debtId,
        amount: '700',
        accountId: receipt.debt.accountId,
        account: { id: receipt.debt.accountId },
      },
      transaction: {
        id: receipt.transactionId,
        accountId: receipt.transaction.accountId,
        account: { id: receipt.transaction.accountId },
        amount: '300',
        economicAmount: '0',
        debtSettlementDebtId: receipt.debtId,
      },
    });
    await expect(
      debts.settle(profile.id, debt.id, { ...command, amount: '301' }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      debts.settle(profile.id, debt.id, {
        ...command,
        clientCommandId: randomUUID(),
      }),
    ).rejects.toThrow('Finance debt not found');
    await expect(
      importer.rollback(profile.id, applied.importId),
    ).rejects.toBeInstanceOf(ConflictException);
    await assertState(profile.id, receipt.debtId, '700', 1);
  });
});
