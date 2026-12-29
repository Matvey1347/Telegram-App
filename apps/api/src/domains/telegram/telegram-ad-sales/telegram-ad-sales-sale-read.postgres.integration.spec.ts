import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramAdSalesSaleReadService } from './telegram-ad-sales-sale-read.service';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Ad sale list in PostgreSQL', () => {
  let db: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    )
      throw new Error(
        'The sale list integration requires a localhost ad_sales_qa_* scratch database',
      );
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('gives the agreed number and price of leads, which the payment window fills in', async () => {
    const workspace = await db.workspace.create({
      data: {
        name: `Ad sales QA ${randomUUID()}`,
        primaryCurrency: 'USD',
        timezone: 'UTC',
      },
    });
    const workspaceId = workspace.id;
    try {
      await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'Synthetic advertiser',
          settlementCurrency: 'USD',
          status: 'CONFIRMED',
          dealKind: 'LEADS',
          leadUnitPrice: 0.5,
          leadCount: 2,
        },
      });
      const service = new TelegramAdSalesSaleReadService(
        db as never,
        {} as never,
        {} as never,
        {
          require: () => Promise.resolve({ workspaceId, memberId: 'member' }),
          can: () => Promise.resolve(true),
        } as never,
      );
      const { items } = await service.listSales('user', {
        page: 1,
        pageSize: 25,
      });
      expect(items).toEqual([
        expect.objectContaining({
          dealKind: 'LEADS',
          leadUnitPrice: '0.5',
          leadCount: 2,
        }),
      ]);
    } finally {
      await db.workspace.delete({ where: { id: workspaceId } });
    }
  });
});
