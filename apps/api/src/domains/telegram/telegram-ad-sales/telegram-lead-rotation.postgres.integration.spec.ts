import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramLeadRotationService } from './telegram-lead-rotation.service';

const url = process.env.ROTATION_TEST_DATABASE_URL;
(url ? describe : describe.skip)('lead rotation in local PostgreSQL', () => {
  let db: PrismaClient, workspaceId: string;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.port !== '5433' || !/^\/e2e_rotation_[a-f0-9]+$/.test(target.pathname))
      throw new Error('Local PostgreSQL on port 5433 is required');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString: url! }) });
    workspaceId = (await db.workspace.create({ data: { name: `rotation-${randomUUID()}` } })).id;
  });
  afterAll(async () => {
    if (workspaceId) {
      await db.workspace.delete({ where: { id: workspaceId } });
      expect(await db.workspace.findUnique({ where: { id: workspaceId } })).toBeNull();
    }
    await db?.$disconnect();
  });
  it('lists all leads, sorts channel history, excludes cancellations and searches other statuses', async () => {
    const user = await db.telegramAdvertiser.create({ data: { workspaceId, displayName: 'Rotation buyer', manualSalesStatus: 'LEADS', leadUnitPrice: '5' } });
    await db.telegramAdvertiser.createMany({ data: Array.from({ length: 300 }, (_, i) => ({ workspaceId, displayName: `bulk-${i}`, manualSalesStatus: 'LEADS' as const })) });
    const other = await db.telegramAdvertiser.create({ data: { workspaceId, displayName: 'Other buyer', manualSalesStatus: 'INTERESTED' } });
    const own = await db.telegramChannel.create({ data: { workspaceId, title: 'Publisher' } });
    const advertised = await Promise.all(['Fresh', 'Used', 'Planned'].map(title => db.telegramAdvertiserChannel.create({ data: { workspaceId, advertiserId: user.id, title,
      links: { create: { workspaceId, advertiserId: user.id, channelName: title, addedOn: new Date(), url: `https://t.me/${title.toLowerCase()}`, normalizedUrl: `t.me/${title.toLowerCase()}` } } }, include: { links: true } })));
    const place = async (index: number, status: 'PUBLISHED' | 'SCHEDULED' | 'CANCELLED', at: string) => db.telegramAdSale.create({ data: {
      workspaceId, advertiserId: user.id, advertiserName: user.displayName, settlementCurrency: 'USD', status: 'CONFIRMED', dealKind: 'LEADS',
      placements: { create: { workspaceId, telegramChannelId: own.id, advertiserLinkId: advertised[index].links[0].id, status, scheduledAt: new Date(at),
        publishedAt: status === 'PUBLISHED' ? new Date(at) : null, timezone: 'UTC', pricingMode: 'FIXED', expectedViews: 0,
        recommendedPrice: 0, minimumPrice: 0, agreedPrice: 0, currency: 'USD' } },
    } });
    await place(0, 'CANCELLED', '2027-01-01T00:00:00Z');
    await place(1, 'PUBLISHED', '2026-10-01T00:00:00Z');
    await place(2, 'SCHEDULED', '2027-01-01T00:00:00Z');
    const service = new TelegramLeadRotationService(db as never, { readScope: async () => ({ workspaceId }) } as never);
    const rows = await service.list('user');
    expect(rows).toHaveLength(301);
    const buyer = rows.find(row => row.id === user.id)!;
    expect(buyer.channels.map(row => row.title)).toEqual(['Fresh', 'Used', 'Planned']);
    expect(buyer.leadConfiguration).toEqual({ hasChannel: true, hasPrice: true });
    expect((await service.list('user', 'Other buyer')).map(row => row.id)).toEqual([other.id]);
  });
});
