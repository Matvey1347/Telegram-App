import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, TelegramAdSaleOrigin } from '@prisma/client';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Editing a deal client in PostgreSQL (#10040)', () => {
  let db: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)) {
      throw new Error('Requires a localhost ad_sales_qa_* scratch database');
    }
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(() => db?.$disconnect());

  it('creates one CRM client when the same deal edit is repeated', async () => {
    const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, passwordHash: 'fixture', name: 'QA' } });
    const workspace = await db.workspace.create({ data: { name: 'QA', primaryCurrency: 'UAH', timezone: 'Europe/Warsaw' } });
    try {
      await db.workspaceMember.create({ data: { workspaceId: workspace.id, userId: user.id, role: 'owner' } });
      const deal = await db.telegramAdSale.create({ data: { workspaceId: workspace.id, advertiserName: 'Direct sale', settlementCurrency: 'UAH' } });
      const workspaceService = { resolveWorkspaceIdForUser: () => Promise.resolve(workspace.id) };
      const cache = { clearByPrefix: () => undefined, clearWorkspacePath: () => undefined };
      const Service = TelegramAdSalesService as unknown as new (...args: unknown[]) => TelegramAdSalesService;
      const sales = new Service(db, workspaceService, {}, cache, {}, {}, ...Array(11).fill({}));
      const request = { advertiserId: null, advertiserName: 'New client' };
      await sales.updateSale(user.id, deal.id, request);
      await sales.updateSale(user.id, deal.id, request);
      const clients = await db.telegramAdvertiser.findMany({ where: { workspaceId: workspace.id, displayName: 'New client' } });
      const saved = await db.telegramAdSale.findUniqueOrThrow({ where: { id: deal.id } });
      expect(clients).toHaveLength(1);
      expect(saved.advertiserId).toBe(clients[0].id);

      const known = await db.telegramAdvertiser.create({ data: { workspaceId: workspace.id, displayName: 'Known client', telegramUsername: 'known_client' } });
      await sales.updateSale(user.id, deal.id, { advertiserId: null, advertiserName: '@known_client' });
      expect((await db.telegramAdSale.findUniqueOrThrow({ where: { id: deal.id } })).advertiserId).toBe(known.id);
      expect(await db.telegramAdvertiser.count({ where: { workspaceId: workspace.id } })).toBe(2);

      const legacy = await db.telegramAdSale.create({ data: { workspaceId: workspace.id, advertiserName: 'Old name', settlementCurrency: 'UAH' } });
      await sales.updateSale(user.id, legacy.id, { advertiserId: null, advertiserName: 'Old name', origin: TelegramAdSaleOrigin.DIRECT_EXTERNAL });
      expect((await db.telegramAdSale.findUniqueOrThrow({ where: { id: legacy.id } })).advertiserId).toBeNull();
      expect(await db.telegramAdvertiser.count({ where: { workspaceId: workspace.id } })).toBe(2);

      await expect(sales.updateSale(user.id, legacy.id, { advertiserId: null, advertiserName: 'Rollback client', sourceTaskId: 'missing-task' })).rejects.toThrow();
      expect(await db.telegramAdvertiser.count({ where: { workspaceId: workspace.id, displayName: 'Rollback client' } })).toBe(0);

      await sales.updateSale(user.id, deal.id, { advertiserId: null, advertiserName: 'Direct sale' });
      expect((await db.telegramAdSale.findUniqueOrThrow({ where: { id: deal.id } })).advertiserId).toBeNull();
      await sales.updateSale(user.id, legacy.id, { advertiserId: null, advertiserName: 'Advertiser', advertiserContact: null, advertiserTelegram: null });
      expect((await db.telegramAdSale.findUniqueOrThrow({ where: { id: legacy.id } })).advertiserId).toBeNull();
      expect(await db.telegramAdvertiser.count({ where: { workspaceId: workspace.id } })).toBe(2);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
