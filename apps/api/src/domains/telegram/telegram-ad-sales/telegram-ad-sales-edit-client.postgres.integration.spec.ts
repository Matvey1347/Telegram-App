import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { updateSale } from './telegram-ad-sales-sale-records';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Editing a deal client in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let saleId: string;
  let operations: Parameters<typeof updateSale>[0];

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error('Requires a localhost ad_sales_qa_* scratch database');
    }
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(() => db?.$disconnect());
  beforeEach(async () => {
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.invalid`,
        passwordHash: 'test',
        name: 'Test',
      },
    });
    const workspace = await db.workspace.create({
      data: { name: 'Test', primaryCurrency: 'USD', timezone: 'UTC' },
    });
    userId = user.id;
    workspaceId = workspace.id;
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Direct sale',
        settlementCurrency: 'USD',
      },
    });
    saleId = sale.id;
    operations = {
      prisma: db,
      workspace: () => Promise.resolve(workspaceId),
      workspaceService: {
        resolveAssignedMemberId: () =>
          Promise.resolve({
            assignedMemberId: 'missing-member',
          }),
      },
      getSaleDetails: () =>
        db.telegramAdSale.findFirstOrThrow({
          where: { id: saleId, workspaceId },
          include: { advertiser: true, placements: true, payments: true },
        }),
      includeSaleRelations: () => ({
        advertiser: true,
        placements: true,
        payments: true,
      }),
      invalidateAvailabilityCache: () => {},
      recalculateAdvertiserStats: async () => {},
      createAdvertiserActivity: async () => {},
      mapSale: (sale: unknown) => sale,
    } as unknown as Parameters<typeof updateSale>[0];
  });
  afterEach(async () => {
    await db.workspace.delete({ where: { id: workspaceId } });
    await db.user.delete({ where: { id: userId } });
  });

  it('creates a client once on repeated and concurrent requests', async () => {
    const dto = {
      advertiserId: null,
      advertiserName: 'New person',
      advertiserContact: 'New person',
      advertiserTelegram: null,
    };
    await Promise.all([
      updateSale(operations, userId, saleId, dto),
      updateSale(operations, userId, saleId, dto),
    ]);
    await updateSale(operations, userId, saleId, dto);
    const clients = await db.telegramAdvertiser.findMany({
      where: { workspaceId },
    });
    const sale = await db.telegramAdSale.findUniqueOrThrow({
      where: { id: saleId },
    });
    expect(clients).toHaveLength(1);
    expect(sale.advertiserId).toBe(clients[0].id);
  });

  it.each(['Ivan', 'Иван 2', 'Реклама 24/7'])(
    'saves and retries a plain name %s',
    async (name) => {
      const dto = {
        advertiserId: null,
        advertiserName: name,
        advertiserContact: name,
        advertiserTelegram: null,
      };
      await updateSale(operations, userId, saleId, dto);
      await updateSale(operations, userId, saleId, dto);
      const clients = await db.telegramAdvertiser.findMany({
        where: { workspaceId },
      });
      expect(clients).toHaveLength(1);
      expect(clients[0].phone).toBeNull();
    },
  );

  it('links two deals concurrently to the same username', async () => {
    const second = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Direct sale',
        settlementCurrency: 'USD',
      },
    });
    const ops = {
      ...operations,
      getSaleDetails: (_workspace: string, id: string) =>
        db.telegramAdSale.findFirstOrThrow({
          where: { id, workspaceId },
          include: { advertiser: true, placements: true, payments: true },
        }),
    } as unknown as typeof operations;
    const dto = {
      advertiserId: null,
      advertiserName: 'new_buyer',
      advertiserContact: '@new_buyer',
      advertiserTelegram: '@new_buyer',
    };
    await Promise.all([
      updateSale(ops, userId, saleId, dto),
      updateSale(ops, userId, second.id, dto),
    ]);
    expect(await db.telegramAdvertiser.count({ where: { workspaceId } })).toBe(
      1,
    );
  });

  it('links an existing username without creating another client', async () => {
    const client = await db.telegramAdvertiser.create({
      data: {
        workspaceId,
        displayName: 'Existing',
        telegramUsername: 'existing_user',
        companyName: 'New company',
      },
    });
    await db.telegramAdSale.update({
      where: { id: saleId },
      data: { advertiserCompanySnapshot: 'Old company' },
    });
    await updateSale(operations, userId, saleId, {
      advertiserId: null,
      advertiserName: 'existing_user',
      advertiserTelegram: '@existing_user',
    });
    expect(
      (await db.telegramAdSale.findUniqueOrThrow({ where: { id: saleId } }))
        .advertiserId,
    ).toBe(client.id);
    expect(
      await db.telegramAdSale.findUniqueOrThrow({ where: { id: saleId } }),
    ).toMatchObject({
      advertiserNameSnapshot: 'Existing',
      advertiserTelegramSnapshot: 'existing_user',
      advertiserCompanySnapshot: 'New company',
    });
    expect(await db.telegramAdvertiser.count({ where: { workspaceId } })).toBe(
      1,
    );
  });

  it('finds an existing contact even when a new username is also provided', async () => {
    const client = await db.telegramAdvertiser.create({
      data: {
        workspaceId,
        displayName: 'Existing',
        email: 'buyer@example.invalid',
      },
    });
    await updateSale(operations, userId, saleId, {
      advertiserId: null,
      advertiserName: 'Buyer',
      advertiserTelegram: '@new_buyer',
      advertiserContact: 'buyer@example.invalid',
    });
    expect(
      (await db.telegramAdSale.findUniqueOrThrow({ where: { id: saleId } }))
        .advertiserId,
    ).toBe(client.id);
    expect(await db.telegramAdvertiser.count({ where: { workspaceId } })).toBe(
      1,
    );
  });

  it('clears a client without creating a direct-sale client', async () => {
    const client = await db.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Existing' },
    });
    await db.telegramAdSale.update({
      where: { id: saleId },
      data: { advertiserId: client.id, advertiserName: 'Existing' },
    });
    await updateSale(operations, userId, saleId, {
      advertiserId: null,
      advertiserName: 'Direct sale',
      advertiserContact: null,
      advertiserTelegram: null,
    });
    expect(
      (await db.telegramAdSale.findUniqueOrThrow({ where: { id: saleId } }))
        .advertiserId,
    ).toBeNull();
    expect(await db.telegramAdvertiser.count({ where: { workspaceId } })).toBe(
      1,
    );
  });

  it('rolls back the client if the sale cannot be saved', async () => {
    await expect(
      updateSale(operations, userId, saleId, {
        advertiserId: null,
        advertiserName: 'Rollback client',
        assignedMemberId: 'missing-member',
      }),
    ).rejects.toThrow();
    expect(await db.telegramAdvertiser.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(
      (await db.telegramAdSale.findUniqueOrThrow({ where: { id: saleId } }))
        .advertiserId,
    ).toBeNull();
  });

  it('does not create a client when only origin changes', async () => {
    await db.telegramAdSale.update({
      where: { id: saleId },
      data: { advertiserName: 'Old name' },
    });
    await updateSale(operations, userId, saleId, { origin: 'REPEAT' });
    const sale = await db.telegramAdSale.findUniqueOrThrow({
      where: { id: saleId },
    });
    expect(sale.advertiserName).toBe('Old name');
    expect(sale.advertiserId).toBeNull();
    expect(await db.telegramAdvertiser.count({ where: { workspaceId } })).toBe(
      0,
    );
  });
});
