import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { FinanceCoreService } from '@consumer-finance/api/catalog/finance-core.service';
import { FinanceInvestmentCashFlowService } from '@consumer-finance/api/investments/finance-investment-cash-flow.service';
import { FinanceInvestmentService } from '@consumer-finance/api/investments/finance-investment.service';
import { FinanceInvestmentValuationService } from '@consumer-finance/api/investments/finance-investment-valuation.service';
import { FinanceSavingsGoalService } from '@consumer-finance/api/savings/finance-savings-goal.service';
import { FinanceSavingsService } from '@consumer-finance/api/savings/finance-savings.service';
import { FinanceSavingsAllocationService } from '@consumer-finance/api/savings/finance-savings-allocation.service';
import { TrashService } from '@api/domains/operations/trash/trash.service';
import { FinanceTrashRestoreService } from '@consumer-finance/api/portability/finance-trash-restore.service';
import { FinanceProposalService } from '@consumer-finance/api/chat-flows/finance-proposal.service';
import { FinanceLedgerService } from '@consumer-finance/api/ledger/finance-ledger.service';
import { FinanceDebtService } from '@consumer-finance/api/obligations/debts/finance-debt.service';
import { FinanceTransferService } from '@consumer-finance/api/transfers/finance-transfer.service';
import { FinanceRegularPaymentService } from '@consumer-finance/api/obligations/regular-payments/finance-regular-payment.service';
import {
  lockFinanceImport,
  lockFinancePreferencesAgainstImport,
  lockFinanceWriterAgainstImport,
} from '@consumer-finance/api/portability/finance-portability-settlements';

const connection = process.env.FINANCE_DEBT_TEST_DATABASE_URL;
const inProgress = expect.objectContaining({
  status: 409,
  response: expect.objectContaining({ code: 'FINANCE_IMPORT_IN_PROGRESS' }),
});

(connection ? describe : describe.skip)('Finance writers during an import on isolated PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let botId: string;
  let userId: string;
  let profileId: string;
  let accountId: string;

  beforeAll(() => {
    const url = new URL(connection!);
    const scratch = /^\/finance_debt_qa_[a-zA-Z0-9_]+$/.test(url.pathname);
    const ci = process.env.CI === 'true' && url.pathname === '/telegram_system_qa_ci';
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !(scratch || ci))
      throw new Error('Requires an isolated localhost scratch database');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: connection! }) });
  });

  beforeEach(async () => {
    const marker = randomUUID();
    workspaceId = (await db.workspace.create({ data: { name: marker, primaryCurrency: 'USD', timezone: 'UTC' } })).id;
    botId = (await db.telegramBotIntegration.create({ data: { workspaceId, label: 'QA' } })).id;
    userId = (await db.telegramBotUser.create({ data: { workspaceId, botIntegrationId: botId, telegramUserId: marker } })).id;
    profileId = (await db.financeProfile.create({
      data: { botIntegrationId: botId, telegramBotUserId: userId, defaultCurrency: 'USD', timezone: 'UTC' },
    })).id;
    accountId = (await db.financeAccount.create({ data: { profileId, name: 'Card', type: 'CARD', currency: 'USD' } })).id;
  });

  afterEach(async () => { await db.workspace.delete({ where: { id: workspaceId } }); });
  afterAll(async () => { await db.$disconnect(); });

  async function holdLock(lock: typeof lockFinanceImport | typeof lockFinanceWriterAgainstImport | typeof lockFinancePreferencesAgainstImport) {
    let release!: () => void;
    let locked!: () => void;
    const acquired = new Promise<void>((resolve) => { locked = resolve; });
    const held = db.$transaction(async (tx) => {
      await lock(tx, profileId);
      locked();
      await new Promise<void>((resolve) => { release = resolve; });
    }, { timeout: 20_000 });
    await acquired;
    return async () => { release(); await held; };
  }

  const ledger = () => new FinanceLedgerService(db as never);
  const debts = () => new FinanceDebtService(db as never, ledger(), { reschedule: jest.fn(), notify: jest.fn() } as never, {} as never);

  it('rejects savings movements during import and permits retry', async () => {
    await db.financeAccount.update({ where: { id: accountId }, data: { openingBalance: '100' } });
    const first = await db.financeSavingsGoal.create({ data: { profileId, name: 'First', targetAmount: '100', currency: 'USD' } });
    const second = await db.financeSavingsGoal.create({ data: { profileId, name: 'Second', targetAmount: '100', currency: 'USD' } });
    const service = new FinanceSavingsService(
      db as never, { profileContext: async () => ({ id: profileId, defaultCurrency: 'USD' }) } as never,
      { goals: async () => [] } as never, new FinanceSavingsAllocationService(), {} as never,
    );
    const base = { accountId, amount: '10', occurredAt: new Date().toISOString() };
    await service.allocate(profileId, first.id, { ...base, idempotencyKey: 'initial' });
    const release = await holdLock(lockFinanceImport);
    try {
      await expect(service.allocate(profileId, first.id, { ...base, idempotencyKey: 'allocate' })).rejects.toEqual(inProgress);
      await expect(service.release(profileId, first.id, { ...base, idempotencyKey: 'release' })).rejects.toEqual(inProgress);
      await expect(service.reallocate(profileId, { ...base, fromGoalId: first.id, toGoalId: second.id, idempotencyKey: 'reallocate' })).rejects.toEqual(inProgress);
      expect(await db.financeSavingsMovement.count({ where: { profileId } })).toBe(1);
    } finally { await release(); }
    await service.allocate(profileId, first.id, { ...base, idempotencyKey: 'allocate' });
    await service.reallocate(profileId, { ...base, fromGoalId: first.id, toGoalId: second.id, idempotencyKey: 'reallocate' });
    await service.release(profileId, first.id, { ...base, idempotencyKey: 'release' });
    expect(await db.financeSavingsMovement.count({ where: { profileId } })).toBe(4);
  });

  it('rejects investment, budget and reminder writes during import and permits retry', async () => {
    const category = await db.financeCategory.create({ data: { profileId, name: 'Food', type: 'EXPENSE' } });
    const investmentData = { profileId, name: 'Fund', type: 'OTHER' as const, currency: 'USD', startedAt: new Date('2026-01-01T00:00:00Z') };
    const active = await db.financeInvestment.create({ data: investmentData });
    const closed = await db.financeInvestment.create({ data: { ...investmentData, status: 'CLOSED', closedAt: new Date('2026-01-02T00:00:00Z') } });
    const reads = { investment: jest.fn().mockResolvedValue({}) };
    const valuations = new FinanceInvestmentValuationService(db as never, ledger(), reads as never);
    const flows = new FinanceInvestmentCashFlowService(db as never, ledger(), reads as never, valuations);
    const investments = new FinanceInvestmentService(db as never, ledger(), reads as never, valuations, flows);
    const core = new FinanceCoreService(db as never);
    const limit = await core.upsertLimit(profileId, { categoryId: category.id, amount: '10', currency: 'USD' });
    const at = '2026-01-03T00:00:00.000Z';
    const input = { name: 'Changed', type: 'OTHER' as const, currency: 'USD', startedAt: '2026-01-01T00:00:00.000Z' };
    const writes: Array<() => Promise<unknown>> = [
      () => investments.create(profileId, input),
      () => investments.update(profileId, active.id, input),
      () => investments.recordCashFlow(profileId, active.id, { kind: 'CONTRIBUTION', accountId, amount: '5', occurredAt: at, idempotencyKey: 'flow' }),
      () => investments.recordValuation(profileId, active.id, { value: '6', valuedAt: at, idempotencyKey: 'value' }),
      () => investments.close(profileId, active.id, { closedAt: at, idempotencyKey: 'close' }),
      () => investments.archive(profileId, closed.id),
      () => core.upsertLimit(profileId, { categoryId: category.id, amount: '20', currency: 'USD' }),
      () => core.deleteLimit(profileId, limit.id),
      () => core.createReminder(profileId, { name: 'Rent', amount: '5', currency: 'USD', dayOfMonth: 1, reminderOffsetMinutes: 0 }),
    ];
    const state = () => Promise.all([
      db.financeInvestment.findMany({ where: { profileId }, orderBy: { id: 'asc' } }),
      db.financeInvestmentCashFlow.count({ where: { profileId } }),
      db.financeInvestmentValuation.count({ where: { profileId } }),
      db.financeSpendingLimit.findMany({ where: { profileId } }),
      db.financeReminder.count({ where: { profileId } }),
    ]);
    const before = await state();
    const release = await holdLock(lockFinanceImport);
    try {
      const outcomes: unknown[] = [];
      for (const write of writes) outcomes.push(await write().then(() => 'written', (error: unknown) => error));
      expect(outcomes).toEqual(writes.map(() => inProgress));
      expect(await state()).toEqual(before);
    } finally { await release(); }
    for (const write of writes) await write();
    expect(await db.financeInvestment.count({ where: { profileId, status: 'ARCHIVED' } })).toBe(1);
    expect(await db.financeSpendingLimit.count({ where: { profileId } })).toBe(0);
    expect(await db.financeReminder.count({ where: { profileId } })).toBe(1);
  });

  it('rejects savings goal changes during import and permits retry', async () => {
    const goal = await db.financeSavingsGoal.create({ data: {
      profileId, name: 'Goal', targetAmount: '100', currency: 'USD',
    } });
    const reads = { goal: jest.fn().mockResolvedValue({ id: goal.id }) };
    const service = new FinanceSavingsGoalService(db as never, reads as never);
    const input = { name: 'Changed', targetAmount: '200', currency: 'USD' };
    const release = await holdLock(lockFinanceImport);
    try {
      await expect(service.create(profileId, input)).rejects.toEqual(inProgress);
      await expect(service.update(profileId, goal.id, input)).rejects.toEqual(inProgress);
      await expect(service.complete(profileId, goal.id)).rejects.toEqual(inProgress);
      await expect(service.archive(profileId, goal.id)).rejects.toEqual(inProgress);
      expect(await db.financeSavingsGoal.count({ where: { profileId } })).toBe(1);
      expect(await db.financeSavingsGoal.findUnique({ where: { id: goal.id } })).toEqual(
        expect.objectContaining({ name: 'Goal', status: 'ACTIVE' }),
      );
    } finally { await release(); }
    await service.update(profileId, goal.id, input);
    expect(await db.financeSavingsGoal.findUnique({ where: { id: goal.id } })).toEqual(
      expect.objectContaining({ name: 'Changed' }),
    );
    await service.complete(profileId, goal.id);
    expect(await db.financeSavingsGoal.findUnique({ where: { id: goal.id } })).toEqual(
      expect.objectContaining({ status: 'COMPLETED' }),
    );
    await service.archive(profileId, goal.id);
    expect(await db.financeSavingsGoal.findUnique({ where: { id: goal.id } })).toEqual(
      expect.objectContaining({ status: 'ARCHIVED' }),
    );
    await service.create(profileId, input);
    expect(await db.financeSavingsGoal.count({ where: { profileId } })).toBe(2);
  });

  it('does not erase a profile while its import is running', async () => {
    const core = new FinanceCoreService(db as never);
    const release = await holdLock(lockFinanceImport);
    try {
      await expect(core.deleteData(profileId)).rejects.toEqual(inProgress);
      expect(await db.financeProfile.findUnique({ where: { id: profileId } })).not.toBeNull();
      expect(await db.financeAccount.findUnique({ where: { id: accountId } })).not.toBeNull();
    } finally {
      await release();
    }
    await expect(core.deleteData(profileId)).resolves.toEqual({ deleted: true });
    expect(await db.financeProfile.findUnique({ where: { id: profileId } })).toBeNull();
  });

  it('erases a profile whose debt has growth history', async () => {
    const debt = await db.financeDebt.create({ data: {
      profileId, accountId, direction: 'OWED_TO_ME', name: 'Debt', amount: '5', currency: 'USD',
      dueAt: new Date(), scheduleTimezone: 'UTC',
    } });
    const transaction = await db.financeTransaction.create({ data: {
      profileId, accountId, type: 'EXPENSE', amount: '2', currency: 'USD',
      amountInDefaultCurrency: '2', exchangeRateToDefault: '1', occurredAt: new Date(),
    } });
    await db.financeDebtGrowth.create({ data: { profileId, debtId: debt.id, transactionId: transaction.id, amount: '2', debtVersion: 2 } });
    await expect(new FinanceCoreService(db as never).deleteData(profileId)).resolves.toEqual({ deleted: true });
    expect(await db.financeProfile.findUnique({ where: { id: profileId } })).toBeNull();
  });

  it('waits for an already active protected writer before erasing a profile', async () => {
    const release = await holdLock(lockFinancePreferencesAgainstImport);
    const deleting = new FinanceCoreService(db as never).deleteData(profileId);
    let response: Awaited<typeof deleting> | 'waiting';
    try {
      response = await Promise.race([deleting, new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), 300))]);
      expect(response).toBe('waiting');
      expect(await db.financeProfile.findUnique({ where: { id: profileId } })).not.toBeNull();
    } finally {
      await release();
    }
    await expect(deleting).resolves.toEqual({ deleted: true });
  });

  it('prevents workspace trash from restoring finance records during an import', async () => {
    const now = new Date();
    await db.financeAccount.update({ where: { id: accountId }, data: { archivedAt: now } });
    const otherAccount = await db.financeAccount.create({ data: { profileId, name: 'Cash', type: 'CASH', currency: 'USD' } });
    const category = await db.financeCategory.create({ data: { profileId, name: 'Food', type: 'EXPENSE', archivedAt: now } });
    const transaction = await db.financeTransaction.create({ data: {
      profileId, accountId, type: 'EXPENSE', amount: '5', currency: 'USD',
      amountInDefaultCurrency: '5', exchangeRateToDefault: '1', occurredAt: now, deletedAt: now,
    } });
    const transfer = await db.financeTransfer.create({ data: {
      profileId, fromAccountId: accountId, toAccountId: otherAccount.id, fromAmount: '5',
      fromCurrency: 'USD', toAmount: '5', toCurrency: 'USD', occurredAt: now, deletedAt: now,
    } });
    const workspace = { requireWorkspaceRole: jest.fn().mockResolvedValue({ workspaceId }) };
    const trash = new TrashService(db as never, workspace as never, new FinanceTrashRestoreService(db as never));
    const records = [
      ['finance_bot_account', accountId], ['finance_bot_category', category.id],
      ['finance_bot_transaction', transaction.id], ['finance_bot_transfer', transfer.id],
    ] as const;
    const release = await holdLock(lockFinanceImport);
    try {
      for (const [kind, id] of records) await expect(trash.restore('admin', kind, id)).rejects.toEqual(inProgress);
      expect((await db.financeAccount.findUniqueOrThrow({ where: { id: accountId } })).archivedAt).not.toBeNull();
      expect((await db.financeCategory.findUniqueOrThrow({ where: { id: category.id } })).archivedAt).not.toBeNull();
      expect((await db.financeTransaction.findUniqueOrThrow({ where: { id: transaction.id } })).deletedAt).not.toBeNull();
      expect((await db.financeTransfer.findUniqueOrThrow({ where: { id: transfer.id } })).deletedAt).not.toBeNull();
    } finally {
      await release();
    }
    workspace.requireWorkspaceRole.mockResolvedValueOnce({ workspaceId: randomUUID() });
    await expect(trash.restore('other-admin', 'finance_bot_account', accountId)).resolves.toEqual({ count: 0 });
    for (const [kind, id] of records) await expect(trash.restore('admin', kind, id)).resolves.toEqual({ count: 1 });
  });

  it('does not restore an investment transaction without its cash flow', async () => {
    const row = await db.financeTransaction.create({ data: {
      profileId, accountId, type: 'EXPENSE', purpose: 'INVESTMENT_CONTRIBUTION', amount: '5', currency: 'USD',
      amountInDefaultCurrency: '5', exchangeRateToDefault: '1', occurredAt: new Date(), deletedAt: new Date(),
    } });
    const workspace = { requireWorkspaceRole: jest.fn().mockResolvedValue({ workspaceId }) };
    const trash = new TrashService(db as never, workspace as never, new FinanceTrashRestoreService(db as never));
    await expect(trash.restore('admin', 'finance_bot_transaction', row.id)).rejects.toMatchObject({ status: 400 });
    expect((await db.financeTransaction.findUniqueOrThrow({ where: { id: row.id } })).deletedAt).not.toBeNull();
  });

  it('prevents account changes while an import holds the lock', async () => {
    const archived = await db.financeAccount.create({ data: {
      profileId, name: 'Archived', type: 'CASH', currency: 'USD', archivedAt: new Date(),
    } });
    const core = new FinanceCoreService(db as never);
    const release = await holdLock(lockFinanceImport);
    try {
      await expect(core.createAccount(profileId, { name: 'New', type: 'CASH' } as never)).rejects.toEqual(inProgress);
      await expect(core.updateAccount(profileId, accountId, { name: 'Changed' })).rejects.toEqual(inProgress);
      await expect(core.archiveAccount(profileId, accountId)).rejects.toEqual(inProgress);
      await expect(core.restoreAccount(profileId, archived.id)).rejects.toEqual(inProgress);
      const current = await db.financeAccount.findUniqueOrThrow({ where: { id: accountId } });
      expect(current.name).toBe('Card');
      expect(current.archivedAt).toBeNull();
      expect((await db.financeAccount.findUniqueOrThrow({ where: { id: archived.id } })).archivedAt).not.toBeNull();
      expect(await db.financeAccount.count({ where: { profileId } })).toBe(2);
    } finally {
      await release();
    }
    await expect(core.updateAccount(profileId, accountId, { name: 'Changed' })).resolves.toMatchObject({ id: accountId });
    await expect(core.restoreAccount(profileId, archived.id)).resolves.toMatchObject({ id: archived.id });
    await expect(core.archiveAccount(profileId, accountId)).resolves.toMatchObject({ id: accountId });
    await expect(core.createAccount(profileId, { name: 'New', type: 'CASH' } as never)).resolves.toMatchObject({ name: 'New' });
  });

  it('rejects debt settlement promptly during import and accepts the same command afterwards', async () => {
    const debt = await db.financeDebt.create({ data: {
      profileId, accountId, direction: 'I_OWE', name: 'Debt', amount: '5', currency: 'USD',
      dueAt: new Date(), scheduleTimezone: 'UTC',
    } });
    const delivery = { cancelPendingInTransaction: jest.fn().mockResolvedValue(0), reschedule: jest.fn() };
    const service = new FinanceDebtService(db as never, ledger(), delivery as never, {} as never);
    const command = { clientCommandId: randomUUID(), amount: '3' };
    const release = await holdLock(lockFinanceImport);
    const settling = service.settle(profileId, debt.id, command).then(
      (result) => ({ result }), (error: unknown) => ({ error }),
    );
    let response: Awaited<typeof settling> | 'timeout';
    try {
      response = await Promise.race([settling, new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 1500))]);
    } finally {
      await release();
    }
    await settling;
    expect(response).toEqual({ error: inProgress });
    expect(await db.financeDebtSettlementReceipt.count({ where: { profileId } })).toBe(0);
    expect(await db.financeTransaction.count({ where: { profileId } })).toBe(0);
    expect((await db.financeDebt.findUniqueOrThrow({ where: { id: debt.id } })).amount.toString()).toBe('5');
    await expect(service.settle(profileId, debt.id, command)).resolves.toMatchObject({ duplicate: false });
    expect(await db.financeDebtSettlementReceipt.count({ where: { profileId } })).toBe(1);
    expect(await db.financeTransaction.count({ where: { profileId } })).toBe(1);
    expect((await db.financeDebt.findUniqueOrThrow({ where: { id: debt.id } })).amount.toString()).toBe('2');
    await expect(service.settle(profileId, debt.id, command)).resolves.toMatchObject({ duplicate: true });
    expect(await db.financeTransaction.count({ where: { profileId } })).toBe(1);
  });

  it('prevents transfer writes while an import holds the lock', async () => {
    const destination = await db.financeAccount.create({ data: { profileId, name: 'Cash', type: 'CASH', currency: 'USD' } });
    const now = new Date();
    const existing = await db.financeTransfer.create({ data: {
      profileId, fromAccountId: accountId, toAccountId: destination.id,
      fromAmount: '5', fromCurrency: 'USD', toAmount: '5', toCurrency: 'USD', occurredAt: now,
    } });
    const transfers = new FinanceTransferService(db as never, {} as never);
    const input = { fromAccountId: accountId, toAccountId: destination.id, amount: '5', toAmount: '5', occurredAt: now.toISOString() };
    const release = await holdLock(lockFinanceImport);
    try {
      await expect(transfers.remove(profileId, existing.id)).rejects.toEqual(inProgress);
      await expect(transfers.create(profileId, input)).rejects.toEqual(inProgress);
      await expect(transfers.update(profileId, existing.id, input)).rejects.toEqual(inProgress);
      expect((await db.financeTransfer.findUniqueOrThrow({ where: { id: existing.id } })).deletedAt).toBeNull();
      expect(await db.financeTransfer.count({ where: { profileId } })).toBe(1);
    } finally {
      await release();
    }
    await expect(transfers.update(profileId, existing.id, input)).resolves.toMatchObject({ id: existing.id });
    await expect(transfers.create(profileId, input)).resolves.toMatchObject({ fromAccountId: accountId, toAccountId: destination.id });
    await expect(transfers.remove(profileId, existing.id)).resolves.toMatchObject({ id: existing.id });
  });

  it('rejects regular-payment changes while an import holds the lock', async () => {
    const release = await holdLock(lockFinanceImport);
    const regular = new FinanceRegularPaymentService(db as never, {} as never);
    try {
      await expect(regular.create(profileId, {} as never)).rejects.toEqual(inProgress);
      await expect(regular.update(profileId, randomUUID(), {} as never)).rejects.toEqual(inProgress);
      await expect(regular.changeStatus(profileId, randomUUID(), 'PAUSED')).rejects.toEqual(inProgress);
      expect(await db.financeRecurringPayment.count({ where: { profileId } })).toBe(0);
    } finally {
      await release();
    }
  });

  it('keeps a deleted transaction recoverable while an import runs', async () => {
    const row = await db.financeTransaction.create({
      data: {
        profileId, accountId, type: 'EXPENSE', amount: '5', currency: 'USD',
        amountInDefaultCurrency: '5', exchangeRateToDefault: '1',
        occurredAt: new Date(), deletedAt: new Date(),
      },
    });
    const release = await holdLock(lockFinanceImport);
    try {
      await expect(ledger().undo(profileId, row.id)).rejects.toEqual(inProgress);
      expect((await db.financeTransaction.findUniqueOrThrow({ where: { id: row.id } })).deletedAt).not.toBeNull();
    } finally {
      await release();
    }
    await expect(ledger().undo(profileId, row.id)).resolves.toMatchObject({ undone: true, duplicate: false });
  });

  it('keeps an active transaction when deletion overlaps an import', async () => {
    const row = await db.financeTransaction.create({
      data: {
        profileId, accountId, type: 'EXPENSE', amount: '5', currency: 'USD',
        amountInDefaultCurrency: '5', exchangeRateToDefault: '1', occurredAt: new Date(),
      },
    });
    const release = await holdLock(lockFinanceImport);
    try {
      await expect(ledger().removeTransaction(profileId, row.id)).rejects.toEqual(inProgress);
      expect((await db.financeTransaction.findUniqueOrThrow({ where: { id: row.id } })).deletedAt).toBeNull();
    } finally {
      await release();
    }
    await expect(ledger().removeTransaction(profileId, row.id)).resolves.toEqual({ deleted: true });
    expect((await db.financeTransaction.findUniqueOrThrow({ where: { id: row.id } })).deletedAt).not.toBeNull();
  });

  it('preserves an investment cash flow when deletion overlaps an import', async () => {
    const now = new Date();
    const investment = await db.financeInvestment.create({ data: {
      profileId, name: 'Test investment', currency: 'USD', startedAt: now,
      totalInvested: '5', totalInvestedInValuationCurrency: '5',
    } });
    const row = await db.financeTransaction.create({ data: {
      profileId, accountId, type: 'EXPENSE', purpose: 'INVESTMENT_CONTRIBUTION', amount: '5',
      currency: 'USD', amountInDefaultCurrency: '5', exchangeRateToDefault: '1',
      amountInValuationCurrency: '5', occurredAt: now,
    } });
    const flow = await db.financeInvestmentCashFlow.create({ data: {
      profileId, investmentId: investment.id, accountId, transactionId: row.id,
      kind: 'CONTRIBUTION', amountInInvestmentCurrency: '5', exchangeRateToInvestment: '1',
      investmentRateAt: now, occurredAt: now, idempotencyKey: randomUUID(), requestFingerprint: 'test',
    } });
    const release = await holdLock(lockFinanceImport);
    try {
      await expect(ledger().removeTransaction(profileId, row.id)).rejects.toEqual(inProgress);
      expect(await db.financeInvestmentCashFlow.findUnique({ where: { id: flow.id } })).not.toBeNull();
      expect((await db.financeTransaction.findUniqueOrThrow({ where: { id: row.id } })).deletedAt).toBeNull();
      expect((await db.financeInvestment.findUniqueOrThrow({ where: { id: investment.id } })).totalInvested.toString()).toBe('5');
    } finally {
      await release();
    }
    await expect(ledger().removeTransaction(profileId, row.id)).resolves.toEqual({ deleted: true, undoable: false });
    expect(await db.financeInvestmentCashFlow.findUnique({ where: { id: flow.id } })).toBeNull();
    expect((await db.financeInvestment.findUniqueOrThrow({ where: { id: investment.id } })).totalInvested.toString()).toBe('0');
  });

  it('rejects every debt write at once instead of timing out', async () => {
    const release = await holdLock(lockFinanceImport);
    try {
      const debtInput = {
        accountId, direction: 'OWE', name: 'Friend', amount: '5', dueDate: '2030-01-01',
        recordTransaction: false,
      } as never;
      const writes: Array<() => Promise<unknown>> = [
        () => debts().create(profileId, debtInput),
        () => debts().update(profileId, randomUUID(), debtInput),
        () => debts().createSharedExpense(profileId, {
          accountId, amount: '10', occurredAt: new Date().toISOString(),
          participants: [{ name: 'Friend', amount: '5', dueDate: '2030-01-01' }],
        } as never, randomUUID()),
        () => debts().remove(profileId, randomUUID()),
        () => debts().removeSharedExpense(profileId, randomUUID(), randomUUID()),
        () => debts().removeSharedExpenseTransaction(profileId, randomUUID()),
      ];
      for (const write of writes) await expect(write()).rejects.toEqual(inProgress);
    } finally {
      await release();
    }
  }, 30_000);

  it('does not report an import while an ordinary debt write holds the lock', async () => {
    const release = await holdLock(lockFinanceWriterAgainstImport);
    const update = new FinanceCoreService(db as never)
      .updateSettings(profileId, { defaultCurrency: 'USD', timezone: 'UTC' })
      .then(() => 'saved', (error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await release();
    expect(await update).toBe('saved');
  });

  it('keeps a proposal confirmable after an import and records it once', async () => {
    const proposals = new FinanceProposalService(db as never, ledger());
    const profile = { id: profileId, workspaceId, defaultCurrency: 'USD', timezone: 'UTC' };
    const { token } = await proposals.createQuick({
      profile, botIntegrationId: botId, telegramBotUserId: userId,
      type: 'EXPENSE', amount: '3', description: 'synthetic',
    });
    const input = { token, botIntegrationId: botId, telegramBotUserId: userId, profile };
    const release = await holdLock(lockFinanceImport);
    try {
      await expect(proposals.confirm(input)).rejects.toEqual(inProgress);
      expect(await db.financeTransaction.count({ where: { profileId } })).toBe(0);
    } finally {
      await release();
    }
    expect((await proposals.confirm(input)).duplicate).toBe(false);
    expect((await proposals.confirm(input)).duplicate).toBe(true);
    expect(await db.financeTransaction.count({ where: { profileId } })).toBe(1);
  });
});
