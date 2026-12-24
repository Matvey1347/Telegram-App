import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type TelegramAdPlacementStatus } from '@prisma/client';
import {
  loadAdSalesProductsForChannelsWithDefaults,
  materializeDefaultAdSalesProducts,
} from './telegram-ad-sales-default-products';

/**
 * Real-PostgreSQL proof of task 9849. Runs only when R9849_DATABASE_URL points
 * to a disposable LOCAL database with the schema applied; skipped otherwise.
 */
const url = process.env.R9849_DATABASE_URL;
const run = url ? describe : describe.skip;
const migration = readFileSync(
  join(
    __dirname,
    '../../../../prisma/migrations/20261224160000_ad_formats_one_hour_top/migration.sql',
  ),
  'utf8',
);

run('one hour on top migration (real Postgres)', () => {
  let client: Client;
  let prisma: PrismaClient;
  let workspaceId: string;
  const channel = (title: string) =>
    prisma.telegramChannel.create({ data: { workspaceId, title } });
  const product = (
    telegramChannelId: string,
    name: string,
    data: { isActive?: boolean; defaultFixedPrice?: number } = {},
  ) => {
    const [top, feed] = name.split('/').map(Number);
    return prisma.telegramAdProduct.create({
      data: {
        workspaceId,
        telegramChannelId,
        name,
        topDurationMinutes: top * 60,
        feedDurationHours: feed,
        deleteAfterHours: feed,
        defaultPricingMode: 'FIXED',
        currency: 'USD',
        ...data,
      },
    });
  };
  const placement = (
    telegramAdSaleId: string,
    telegramChannelId: string,
    telegramAdProductId: string,
    status: TelegramAdPlacementStatus,
    [top, feed]: [number, number],
  ) =>
    prisma.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId,
        telegramChannelId,
        telegramAdProductId,
        status,
        scheduledAt: new Date('2026-12-30T10:00:00Z'),
        timezone: 'Europe/Kyiv',
        pricingMode: 'MANUAL',
        expectedViews: 0,
        recommendedPrice: 10,
        minimumPrice: 5,
        agreedPrice: 200,
        currency: 'USD',
        topDurationMinutesSnapshot: top,
        feedDurationHoursSnapshot: feed,
      },
    });
  const productsOf = (telegramChannelId: string) =>
    prisma.telegramAdProduct.findMany({
      where: { telegramChannelId },
      orderBy: { name: 'asc' },
    });

  beforeAll(async () => {
    client = new Client({ connectionString: url });
    await client.connect();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url }),
    });
    workspaceId = (await prisma.workspace.create({ data: { name: 'ZZ 9849' } }))
      .id;
  });

  afterAll(async () => {
    await prisma?.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma?.$disconnect();
    await client?.end();
  });

  it('renames formats in place, keeps prices and only shortens unfinished deals', async () => {
    const { id: channelId } = await channel('plain');
    const day2 = await product(channelId, '2/48', { defaultFixedPrice: 150 });
    const day3 = await product(channelId, '3/72', { defaultFixedPrice: 210 });
    const sale = await prisma.telegramAdSale.create({
      data: { workspaceId, advertiserName: 'A', settlementCurrency: 'USD' },
    });
    const cases: Array<[TelegramAdPlacementStatus, [number, number], number]> =
      [
        ['DRAFT', [120, 48], 60],
        ['RESERVED', [180, 72], 60],
        ['SCHEDULED', [120, 48], 60],
        ['PUBLISHED', [180, 72], 60],
        ['COMPLETED', [120, 48], 120],
        ['CANCELLED', [180, 72], 180],
        ['SCHEDULED', [120, 24], 120],
      ];
    const placed = await Promise.all(
      cases.map(([status, hours]) =>
        placement(sale.id, channelId, day2.id, status, hours),
      ),
    );

    await client.query(migration);

    expect(await productsOf(channelId)).toEqual([
      { ...day2, name: '1/48', topDurationMinutes: 60 },
      { ...day3, name: '1/72', topDurationMinutes: 60 },
    ]);
    for (const [index, before] of placed.entries()) {
      await expect(
        prisma.telegramAdSalePlacement.findUnique({ where: { id: before.id } }),
      ).resolves.toEqual({
        ...before,
        topDurationMinutesSnapshot: cases[index][2],
      });
    }
  });

  it.each([
    ['both on sale: the new name stays', true, true, '1/48'],
    ['only the old one on sale: it stays', true, false, '2/48'],
  ])(
    'merges a channel that already has 1/48 (%s)',
    async (title, oldActive, newActive, kept) => {
      const { id: channelId } = await channel(title);
      const former = await product(channelId, '2/48', { isActive: oldActive });
      const renamed = await product(channelId, '1/48', { isActive: newActive });
      const sale = await prisma.telegramAdSale.create({
        data: { workspaceId, advertiserName: 'B', settlementCurrency: 'USD' },
      });
      const linked: Array<Record<'snapshot' | 'deal', { id: string }>> = [];
      for (const { id } of [former, renamed]) {
        const snapshot = await prisma.telegramAdPriceSnapshot.create({
          data: {
            workspaceId,
            telegramChannelId: channelId,
            telegramAdProductId: id,
            source: 'test',
            methodVersion: 'test',
            statisticsWindowDays: 1,
            postsSampleCount: 1,
            expectedViews: 1,
            targetCpm: 1,
            recommendedPrice: 1,
            minimumPrice: 1,
            currency: 'USD',
          },
        });
        const deal = await placement(sale.id, channelId, id, 'DRAFT', [60, 48]);
        linked.push({ snapshot, deal });
      }

      await client.query(migration);

      const keptId = kept === '1/48' ? renamed.id : former.id;
      expect(await productsOf(channelId)).toEqual([
        expect.objectContaining({
          id: keptId,
          name: '1/48',
          isActive: true,
          topDurationMinutes: 60,
        }),
      ]);
      for (const { snapshot, deal } of linked) {
        await expect(
          prisma.telegramAdPriceSnapshot.findUnique({
            where: { id: snapshot.id },
          }),
        ).resolves.toMatchObject({ telegramAdProductId: keptId });
        await expect(
          prisma.telegramAdSalePlacement.findUnique({ where: { id: deal.id } }),
        ).resolves.toMatchObject({ telegramAdProductId: keptId });
      }
    },
  );

  it('renames formats inside message templates and leaves the others alone', async () => {
    const [renamed, untouched] = await Promise.all([
      prisma.telegramChannelMessageTemplate.create({
        data: {
          workspaceId,
          bodyTemplate: 'x',
          excludedProductNames: ['3/72', '1/24', '1/72'],
          viewProductNames: ['1/24', '2/48'],
          productNameOverrides: { '2/48': 'Дві доби', '1/24': 'Доба' },
          bundleBasePriceOverrides: {
            '2/48': '700',
            '1/48': '650',
            '3/72': '900',
          },
        },
      }),
      prisma.telegramChannelMessageTemplate.create({
        data: {
          workspaceId,
          bodyTemplate: 'x',
          excludedProductNames: ['1/24', '1/24'],
          productNameOverrides: { 'No auto-delete': 'Без видалення' },
        },
      }),
    ]);

    await client.query(migration);

    await expect(
      prisma.telegramChannelMessageTemplate.findUnique({
        where: { id: renamed.id },
      }),
    ).resolves.toEqual({
      ...renamed,
      excludedProductNames: ['1/72', '1/24'],
      viewProductNames: ['1/24', '1/48'],
      productNameOverrides: { '1/48': 'Дві доби', '1/24': 'Доба' },
      bundleBasePriceOverrides: { '1/48': '650', '1/72': '900' },
    });
    await expect(
      prisma.telegramChannelMessageTemplate.findUnique({
        where: { id: untouched.id },
      }),
    ).resolves.toEqual(untouched);
  });

  it('hides formats an old API instance creates again after the migration', async () => {
    const { id: channelId } = await channel('rolling deploy');
    await materializeDefaultAdSalesProducts(prisma as never, {
      workspaceId,
      channelId,
      currency: 'USD',
    });
    // The owner switched 1/72 off; the old instance brings back an active 3/72.
    await prisma.telegramAdProduct.updateMany({
      where: { telegramChannelId: channelId, name: '1/72' },
      data: { isActive: false },
    });
    await product(channelId, '2/48');
    await product(channelId, '3/72');

    const products = await loadAdSalesProductsForChannelsWithDefaults(prisma, {
      workspaceId,
      channels: [{ id: channelId }],
    });

    expect(products.map((item) => [item.name, item.isActive])).toEqual([
      ['1/24', true],
      ['1/48', true],
      ['No auto-delete', true],
      ['1/72', false],
    ]);
    expect(await productsOf(channelId)).toHaveLength(6);
  });
});
