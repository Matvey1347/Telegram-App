import { createHash, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { exportFinanceData } from '@consumer-finance/api/catalog/finance-portability';
import type { FinanceImportRequest } from '@consumer-finance/api/portability/finance-consumer-auth.guard';
import { FinanceImportController } from '@consumer-finance/api/portability/finance-import.controller';
import { FinanceImportRunsService } from '@consumer-finance/api/portability/finance-import-runs.service';
import { FinanceImportService } from '@consumer-finance/api/portability/finance-import.service';

const connection = process.env.FINANCE_DEBT_TEST_DATABASE_URL;
const day = new Date('2026-01-10T12:00:00.000Z');

(connection ? describe : describe.skip)('Replace and roll back Finance data on isolated PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let profileId: string;
  let accountId: string;
  let goalId: string;
  let controller: FinanceImportController;
  let request: FinanceImportRequest;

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
    const bot = await db.telegramBotIntegration.create({ data: { workspaceId, label: 'QA' } });
    const user = await db.telegramBotUser.create({ data: { workspaceId, botIntegrationId: bot.id, telegramUserId: marker } });
    profileId = (await db.financeProfile.create({
      data: { botIntegrationId: bot.id, telegramBotUserId: user.id, defaultCurrency: 'USD', timezone: 'UTC' },
    })).id;
    accountId = (await db.financeAccount.create({
      data: { profileId, name: 'Card', type: 'CARD', currency: 'USD', openingBalance: 100 },
    })).id;
    const food = await db.financeCategory.create({ data: { profileId, name: 'Food', type: 'EXPENSE' } });
    const salary = await db.financeCategory.create({ data: { profileId, name: 'Salary', type: 'INCOME' } });
    await db.financeProfile.update({
      where: { id: profileId }, data: { defaultExpenseCategoryId: food.id, defaultIncomeCategoryId: salary.id },
    });
    await db.financeMerchantMapping.create({ data: { profileId, merchantNormalized: 'shop', categoryId: food.id } });
    await db.financeInvestment.create({ data: {
      profileId, name: 'Fund', type: 'OTHER', customTypeName: 'Startup', customTypeEmoji: '🚀', currency: 'USD', startedAt: day,
    } });
    goalId = (await db.financeSavingsGoal.create({
      data: { profileId, name: 'Trip', targetAmount: 100, currency: 'USD', currentAllocated: 20, linkedAllocated: 20 },
    })).id;
    const rate = { available: true, rate: 1, rateAt: day, stale: false };
    const imports = new FinanceImportService(
      db as never,
      {
        prepareRateSource: async () => rate,
        prepareHistoricalRateSources: async (_workspace: string, dates: Date[]) =>
          new Map(dates.map((date) => [date.toISOString(), rate])),
      } as never,
      { ensureCurrentRates: jest.fn(), ensureRates: jest.fn() } as never,
      { notify: jest.fn() } as never,
      {} as never,
    );
    controller = new FinanceImportController(imports, new FinanceImportRunsService());
    request = { financeConsumerSession: { profileId } } as FinanceImportRequest;
  });

  afterEach(async () => { await db.workspace.delete({ where: { id: workspaceId } }); });
  afterAll(async () => { await db.$disconnect(); });

  async function movement(kind: 'ALLOCATE' | 'RELEASE', amount: number, occurredAt = day) {
    const id = randomUUID();
    await db.financeSavingsMovement.create({ data: {
      id, profileId, accountId, kind, amount, occurredAt, currency: 'USD', amountInValuationCurrency: amount,
      ...(kind === 'ALLOCATE' ? { toGoalId: goalId } : { fromGoalId: goalId }),
      exchangeRateToValuation: 1, valuationRateAt: occurredAt, idempotencyKey: id, requestFingerprint: id,
    } });
  }

  async function replace(document: object) {
    const buffer = Buffer.from(JSON.stringify(document));
    const hash = createHash('sha256').update(buffer).digest('hex');
    controller.startImport(
      request, { buffer, originalname: 'backup.json' } as Express.Multer.File, 'REPLACE', `${randomUUID()}:${hash}`,
    );
    return finished();
  }

  async function add(document: object) {
    const buffer = Buffer.from(JSON.stringify(document));
    controller.startImport(request, { buffer, originalname: 'backup.json' } as Express.Multer.File, 'ADD');
    expect(await finished()).toMatchObject({ state: 'SUCCEEDED', result: { duplicate: false } });
  }

  async function finished() {
    for (;;) {
      const run = controller.currentImport(request).run!;
      if (run.state !== 'RUNNING') return run;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  async function snapshot() {
    const profile = await db.financeProfile.findUniqueOrThrow({ where: { id: profileId } });
    const categories = await db.financeCategory.findMany({ where: { profileId } });
    const name = (id?: string | null) => categories.find((row) => row.id === id)?.name;
    const mappings = await db.financeMerchantMapping.findMany({ where: { profileId } });
    const goals = await db.financeSavingsGoal.findMany({ where: { profileId } });
    const investments = await db.financeInvestment.findMany({ where: { profileId } });
    return {
      defaults: [name(profile.defaultExpenseCategoryId), name(profile.defaultIncomeCategoryId)],
      mappings: mappings.map((row) => [row.merchantNormalized, name(row.categoryId)]),
      goals: goals.map((row) => [row.name, row.currentAllocated.toString()]),
      investments: investments.map((row) => [row.name, row.customTypeName, row.customTypeEmoji]),
    };
  }

  // The app dates savings actions by day and lets a release precede its allocation.
  it.each([
    ['the same day', day],
    ['an earlier day', new Date('2026-01-08T12:00:00.000Z')],
  ])('keeps the data when money was released on %s', async (_name, releasedAt) => {
    await movement('RELEASE', 30, releasedAt);
    await movement('ALLOCATE', 50);
    const original = await snapshot();
    expect(original).toEqual({
      defaults: ['Food', 'Salary'],
      mappings: [['shop', 'Food']],
      goals: [['Trip', '20']],
      investments: [['Fund', 'Startup', '🚀']],
    });

    const run = await replace(await exportFinanceData(db as never, profileId));
    expect(run).toMatchObject({ state: 'SUCCEEDED', mode: 'REPLACE' });
    expect(await snapshot()).toEqual(original);

    await db.financeSavingsMovement.deleteMany({ where: { profileId } });
    await db.financeSavingsGoal.deleteMany({ where: { profileId } });
    await controller.rollback(request, run.result!.importId, 'ROLLBACK FINANCE IMPORT');
    expect(await snapshot()).toEqual(original);
  });

  it('refuses to replace data that the rollback could not restore', async () => {
    const backup = await exportFinanceData(db as never, profileId);
    await movement('RELEASE', 30);
    const run = await replace(backup);
    expect(run).toMatchObject({ state: 'FAILED', error: { code: 'FINANCE_ROLLBACK_SNAPSHOT_NOT_RESTORABLE' } });
    expect(await db.financeSavingsMovement.count({ where: { profileId } })).toBe(1);
  });

  async function wipe() {
    await db.financeSavingsMovement.deleteMany({ where: { profileId } });
    await db.financeSavingsGoal.deleteMany({ where: { profileId } });
    await db.financeInvestment.deleteMany({ where: { profileId } });
    await db.financeTransaction.deleteMany({ where: { profileId } });
    await db.financeMerchantMapping.deleteMany({ where: { profileId } });
    await db.financeCategory.deleteMany({ where: { profileId } });
    await db.financeAccount.deleteMany({ where: { profileId } });
    await db.financeProfile.update({ where: { id: profileId }, data: { defaultExpenseCategoryId: null, defaultIncomeCategoryId: null } });
  }

  it('carries sellers, default categories and the origin of operations in the file', async () => {
    await movement('ALLOCATE', 20);
    await db.financeTransaction.create({ data: {
      profileId, accountId, type: 'EXPENSE', amount: 5, economicAmount: 5, currency: 'USD', amountInDefaultCurrency: 5,
      exchangeRateToDefault: 1, occurredAt: day, source: 'RECEIPT', merchantDisplay: 'Big  Shop', merchantNormalized: 'big shop',
    } });
    const original = await snapshot();
    const backup = await exportFinanceData(db as never, profileId);
    await wipe();
    expect(await replace(backup)).toMatchObject({ state: 'SUCCEEDED' });
    expect(await snapshot()).toEqual(original);
    expect(await db.financeTransaction.findFirst({ where: { profileId } })).toMatchObject({ source: 'RECEIPT', merchantNormalized: 'big shop' });
  });

  it('returns to the preferences of the backup and rolls back to the newer ones', async () => {
    await movement('ALLOCATE', 20);
    const backup = await exportFinanceData(db as never, profileId);
    const original = await snapshot();
    const later = await db.financeCategory.create({ data: { profileId, name: 'Later', type: 'EXPENSE' } });
    await db.financeMerchantMapping.updateMany({ where: { profileId }, data: { categoryId: later.id } });
    await db.financeProfile.update({ where: { id: profileId }, data: { defaultExpenseCategoryId: later.id } });
    const run = await replace(backup);
    expect(run).toMatchObject({ state: 'SUCCEEDED' });
    expect(await snapshot()).toEqual(original);
    await controller.rollback(request, run.result!.importId, 'ROLLBACK FINANCE IMPORT');
    expect(await snapshot()).toMatchObject({ defaults: ['Later', 'Salary'], mappings: [['shop', 'Later']] });
  });

  it('adds preferences from a file without changing the ones already chosen', async () => {
    const backup = await exportFinanceData(db as never, profileId);
    backup.data.categories = backup.data.categories!.map((row) =>
      row.name === 'Food' ? { ...row, name: 'Imported', merchants: ['shop', 'New Seller'] } : row,
    );
    await db.financeProfile.update({ where: { id: profileId }, data: { defaultIncomeCategoryId: null } });
    await add(backup);
    const { defaults, mappings } = await snapshot();
    expect(defaults).toEqual(['Food', 'Salary']);
    expect(mappings.sort()).toEqual([['new seller', 'Imported'], ['shop', 'Food']]);
  });

  it('replaces data whose preferences already point at a deleted category', async () => {
    const backup = await exportFinanceData(db as never, profileId);
    backup.data.categories = backup.data.categories!
      .filter((row) => row.name !== 'Food')
      .map(({ merchants: _merchants, isDefault: _isDefault, ...row }) => row);
    await db.financeCategory.deleteMany({ where: { profileId, name: 'Food' } });
    expect(await replace(backup)).toMatchObject({ state: 'SUCCEEDED' });
    expect(await snapshot()).toMatchObject({ defaults: [undefined, 'Salary'], mappings: [] });
    expect(await db.financeProfile.findUnique({ where: { id: profileId } })).toMatchObject({ defaultExpenseCategoryId: null });
  });

  it('rolls back a profile whose default category is archived', async () => {
    await movement('ALLOCATE', 20);
    const backup = await exportFinanceData(db as never, profileId);
    await db.financeCategory.updateMany({ where: { profileId, name: 'Food' }, data: { archivedAt: day } });
    const original = await snapshot();
    const run = await replace(backup);
    expect(run).toMatchObject({ state: 'SUCCEEDED' });
    await controller.rollback(request, run.result!.importId, 'ROLLBACK FINANCE IMPORT');
    expect(await snapshot()).toEqual(original);
    expect((await db.financeCategory.findFirstOrThrow({ where: { profileId, name: 'Food' } })).archivedAt).toEqual(day);
  });

  it('adds no archived default and repairs preferences of a deleted category', async () => {
    const food = await db.financeCategory.update({
      where: { id: (await db.financeCategory.findFirstOrThrow({ where: { profileId, name: 'Food' } })).id }, data: { key: 'food' },
    });
    const backup = await exportFinanceData(db as never, profileId);
    await db.financeCategory.update({ where: { id: food.id }, data: { archivedAt: day } });
    await db.financeProfile.update({ where: { id: profileId }, data: { defaultExpenseCategoryId: null } });
    await add(backup);
    expect((await snapshot()).defaults).toEqual([undefined, 'Salary']);

    await db.financeCategory.delete({ where: { id: food.id } });
    await db.financeProfile.update({ where: { id: profileId }, data: { defaultExpenseCategoryId: food.id } });
    await add({ ...backup, settings: { ...backup.settings, displayName: 'Again' } });
    expect(await snapshot()).toMatchObject({ defaults: ['Food', 'Salary'], mappings: [['shop', 'Food']] });
  });

  it.each(['merchants', 'isDefault'] as const)('keeps the preferences a file with only %s does not mention', async (field) => {
    const original = await snapshot();
    const backup = await exportFinanceData(db as never, profileId);
    backup.data.categories = backup.data.categories!.map(({ merchants, isDefault, ...row }) => ({
      ...row, ...(field === 'merchants' ? { merchants } : { isDefault }),
    }));
    backup.data.savingsGoals = [];
    expect(await replace(backup)).toMatchObject({ state: 'SUCCEEDED' });
    const { defaults, mappings } = await snapshot();
    expect({ defaults, mappings }).toEqual({ defaults: original.defaults, mappings: original.mappings });
  });

  it.each(['EXPENSE', 'INCOME'] as const)('keeps the other default when a file states only the %s one', async (type) => {
    const original = await snapshot();
    const backup = await exportFinanceData(db as never, profileId);
    backup.data.categories = backup.data.categories!.map(({ isDefault, ...row }) => ({
      ...row, ...(row.type === type ? { isDefault } : {}),
    }));
    backup.data.savingsGoals = [];
    expect(await replace(backup)).toMatchObject({ state: 'SUCCEEDED' });
    expect((await snapshot()).defaults).toEqual(original.defaults);
  });
});
