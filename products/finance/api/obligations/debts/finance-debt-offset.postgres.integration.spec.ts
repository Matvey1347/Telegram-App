import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { exportFinanceData } from '@consumer-finance/api/catalog/finance-portability';
import { validateFinanceImportDocument } from '@consumer-finance/api/portability/finance-import-validator';
import { FinanceDebtService } from './finance-debt.service';
import { FinanceLedgerService } from '@consumer-finance/api/ledger/finance-ledger.service';
import { FinanceImportService } from '@consumer-finance/api/portability/finance-import.service';
import { TelegramBotDeliveryService } from '@api/domains/telegram/telegram-bots/core/telegram-bot-delivery.service';
import { TelegramBotDeliveryWriterService } from '@api/domains/telegram/telegram-bots/core/telegram-bot-delivery-writer';
import { TelegramBotRuntimeEnvironmentService } from '@api/domains/telegram/telegram-bots/core/telegram-bot-runtime-environment.service';
import { TelegramBotRuntimeExecutionContext } from '@api/domains/telegram/telegram-bots/core/telegram-bot-runtime-execution-context';
import { FinanceObligationTelegramPresenter } from '@consumer-finance/bot/finance-obligation-telegram.presenter';

const connectionString = process.env.FINANCE_DEBT_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Debt offset in isolated PostgreSQL', () => {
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

  async function pair(counterAmount = 400, counterCurrency = 'USD') {
    const base = await fixture('I_OWE');
    const counter = await db.financeDebt.create({
      data: {
        profileId: base.profile.id,
        accountId: base.account.id,
        direction: 'OWED_TO_ME',
        name: 'Counter debt',
        amount: counterAmount,
        currency: counterCurrency,
        dueAt: new Date('2027-01-01'),
        scheduleTimezone: 'UTC',
      },
    });
    const command = (amount: string) => ({
      clientCommandId: randomUUID(),
      counterDebtId: counter.id,
      amount,
      debtVersion: base.debt.version,
      counterDebtVersion: counter.version,
    });
    const state = async () => {
      const rows = await db.financeDebt.findMany({
        where: { profileId: base.profile.id },
      });
      const one = (id: string) => {
        const row = rows.find((item) => item.id === id)!;
        return [row.amount.toString(), row.status];
      };
      return { debt: one(base.debt.id), counter: one(counter.id) };
    };
    const receipts = () =>
      db.financeDebtSettlementReceipt.count({
        where: { profileId: base.profile.id },
      });
    return { ...base, counter, command, state, receipts };
  }

  it('closes the smaller debt, keeps the rest open and moves no cash', async () => {
    const { profile, account, debt, counter, command, state } = await pair();
    const { debts, delivery } = service(db);
    const result = await debts.offset(profile.id, debt.id, command('400'));
    expect(result).toMatchObject({
      duplicate: false,
      debt: { amount: '600', status: 'OPEN', settledAt: null },
      counterDebt: {
        amount: '0',
        status: 'SETTLED',
        settledAt: expect.any(String),
        settlementTransactionId: null,
      },
    });
    expect(await state()).toEqual({
      debt: ['600', 'OPEN'],
      counter: ['0', 'SETTLED'],
    });
    expect(
      await db.financeTransaction.count({ where: { profileId: profile.id } }),
    ).toBe(0);
    expect(delivery.reschedule).toHaveBeenCalledTimes(1);

    const { items } = await debts.list(profile.id, { limit: 30 });
    const history = (id: string) =>
      items.find((item) => item.id === id)?.settlements;
    expect(history(debt.id)).toEqual([
      expect.objectContaining({
        amount: '400',
        counterDebt: { id: counter.id, name: 'Counter debt' },
      }),
    ]);
    expect(history(counter.id)).toEqual([
      expect.objectContaining({
        amount: '400',
        counterDebt: { id: debt.id, name: 'QA debt' },
      }),
    ]);

    // The remainder is still payable from an account.
    const paid = await debts.settle(profile.id, debt.id, {
      clientCommandId: randomUUID(),
      accountId: account.id,
    });
    expect(paid.debt).toMatchObject({ amount: '0', status: 'SETTLED' });
    expect(paid.transaction.amount.toString()).toBe('600');
  });

  it('offsets a part and protects both histories from edit and delete', async () => {
    const { profile, account, debt, counter, command, state } = await pair();
    const { debts } = service(db);
    await debts.offset(profile.id, debt.id, command('150.25'));
    expect(await state()).toEqual({
      debt: ['849.75', 'OPEN'],
      counter: ['249.75', 'OPEN'],
    });
    for (const id of [debt.id, counter.id]) {
      await expect(debts.remove(profile.id, id)).rejects.toMatchObject({
        status: 409,
      });
      await expect(
        debts.update(profile.id, id, {
          direction: 'I_OWE',
          name: 'Changed',
          amount: '1',
          accountId: account.id,
          dueDate: '2027-01-01',
        }),
      ).rejects.toMatchObject({ status: 409 });
    }
  });

  it('replays one command once and rejects its id for another request', async () => {
    const { profile, debt, command, state, receipts } = await pair();
    const { debts } = service(db);
    const input = command('100');
    await debts.offset(profile.id, debt.id, input);
    await expect(
      debts.offset(profile.id, debt.id, input),
    ).resolves.toMatchObject({ duplicate: true, debt: { amount: '900' } });
    await expect(
      debts.offset(profile.id, debt.id, { ...input, amount: '50' }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await state()).toMatchObject({ debt: ['900', 'OPEN'] });
    expect(await receipts()).toBe(2);
  });

  it('never overpays when two offsets or an offset and a payment race', async () => {
    const { profile, debt, command, state, receipts } = await pair();
    const outcomes = await Promise.allSettled([
      service(db).debts.offset(profile.id, debt.id, command('400')),
      service(second).debts.offset(profile.id, debt.id, command('300')),
    ]);
    expect(outcomes.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(await receipts()).toBe(2);
    const { debt: mine, counter } = await state();
    expect(1000 - Number(mine[0])).toBe(400 - Number(counter[0]));

    const other = await pair();
    const same = other.command('400');
    const replayed = await Promise.all([
      service(db).debts.offset(other.profile.id, other.debt.id, same),
      service(second).debts.offset(other.profile.id, other.debt.id, same),
    ]);
    expect(replayed.map((item) => item.duplicate).sort()).toEqual([false, true]);
    expect(await other.state()).toEqual({
      debt: ['600', 'OPEN'],
      counter: ['0', 'SETTLED'],
    });

    const mixed = await pair();
    await Promise.allSettled([
      service(db).debts.offset(mixed.profile.id, mixed.debt.id, mixed.command('400')),
      service(second).debts.settle(mixed.profile.id, mixed.counter.id, {
        clientCommandId: randomUUID(),
        amount: '400',
      }),
    ]);
    const rows = await db.financeDebtSettlementReceipt.findMany({
      where: { profileId: mixed.profile.id, debtId: mixed.counter.id },
    });
    expect(rows).toHaveLength(1);
    expect((await mixed.state()).counter).toEqual(['0', 'SETTLED']);
  });

  it('rejects foreign, same-side, cross-currency, oversized and stale offsets', async () => {
    const own = await pair();
    const foreign = await pair();
    const euro = await pair(400, 'EUR');
    const { debts } = service(db);
    const run = (input: object, profileId = own.profile.id, id = own.debt.id) =>
      debts.offset(profileId, id, { ...own.command('100'), ...input });
    await expect(run({ counterDebtId: foreign.counter.id })).rejects.toMatchObject({ status: 404 });
    await expect(run({}, foreign.profile.id)).rejects.toMatchObject({ status: 404 });
    await expect(
      debts.offset(euro.profile.id, euro.debt.id, euro.command('100')),
    ).rejects.toMatchObject({ status: 400 });
    await expect(run({ counterDebtId: own.debt.id })).rejects.toMatchObject({ status: 400 });
    await expect(run({ amount: '400.01' })).rejects.toMatchObject({ status: 400 });
    await expect(run({ amount: '0' })).rejects.toMatchObject({ status: 400 });
    await expect(run({ counterDebtVersion: 7 })).rejects.toMatchObject({
      status: 409,
      response: { code: 'FINANCE_DEBT_CHANGED' },
    });
    await db.financeDebt.update({
      where: { id: own.counter.id },
      data: { direction: 'I_OWE' },
    });
    await expect(run({})).rejects.toMatchObject({ status: 400 });
    for (const item of [own, foreign, euro]) expect(await item.receipts()).toBe(0);
  });

  it('survives export, replacement import and rollback', async () => {
    const { profile, debt, counter, command } = await pair();
    const { debts } = service(db);
    await debts.offset(profile.id, debt.id, command('400'));
    const exported = await exportFinanceData(db as never, profile.id);
    expect(() => validateFinanceImportDocument(exported)).not.toThrow();

    const conversion = {
      prepareRateSource: async () => ({ getRateMetadata: async () => null }),
      prepareHistoricalRateSources: async () => new Map(),
    };
    const runtime = new TelegramBotDeliveryService(
      db as never,
      undefined as never,
      undefined as never,
      new TelegramBotRuntimeEnvironmentService(),
      new TelegramBotRuntimeExecutionContext(),
      undefined as never,
    );
    const importer = new FinanceImportService(
      db as never,
      conversion as never,
      { ensureCurrentRates: jest.fn(), ensureRates: jest.fn() } as never,
      new TelegramBotDeliveryWriterService(runtime),
      new FinanceObligationTelegramPresenter(),
    );
    const check = async () => {
      const { items } = await debts.list(profile.id, { limit: 30 });
      const mine = items.find((item) => item.direction === 'I_OWE')!;
      const theirs = items.find((item) => item.direction === 'OWED_TO_ME')!;
      expect(items).toHaveLength(2);
      expect(mine).toMatchObject({
        amount: '600',
        settlements: [{ amount: '400', counterDebt: { id: theirs.id } }],
      });
      expect(theirs).toMatchObject({
        amount: '0',
        status: 'SETTLED',
        settlements: [{ amount: '400', counterDebt: { id: mine.id } }],
      });
      return mine;
    };
    const applied = await importer.import(
      profile.id,
      { ...exported, mode: 'REPLACE' },
      () => undefined,
      new AbortController().signal,
    );
    expect((await check()).id).not.toBe(debt.id);
    await importer.rollback(profile.id, applied.importId);
    await check();

    const broken = structuredClone(exported) as unknown as {
      data: { debtSettlementHistory: Array<{ debtRef: string }> };
    };
    broken.data.debtSettlementHistory = broken.data.debtSettlementHistory.filter(
      (row) => row.debtRef !== counter.id,
    );
    expect(() => validateFinanceImportDocument(broken)).toThrow();
  });
});
