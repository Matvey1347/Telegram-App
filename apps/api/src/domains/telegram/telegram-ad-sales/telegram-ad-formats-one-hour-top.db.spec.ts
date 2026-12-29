import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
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
    telegramAdProductId: string | null,
  ) =>
    prisma.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId,
        telegramChannelId,
        telegramAdProductId,
        scheduledAt: new Date(Date.now() + 86_400_000),
        timezone: 'Europe/Kyiv',
        pricingMode: 'MANUAL',
        expectedViews: 0,
        recommendedPrice: 10,
        minimumPrice: 5,
        agreedPrice: 200,
        currency: 'USD',
        topDurationMinutesSnapshot: 120,
        feedDurationHoursSnapshot: 48,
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
    prisma = testPrismaClient({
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

  it('renames formats in place and keeps their prices', async () => {
    const { id: channelId } = await channel('plain');
    const day2 = await product(channelId, '2/48', { defaultFixedPrice: 150 });
    const day3 = await product(channelId, '3/72', { defaultFixedPrice: 210 });

    await client.query(migration);

    expect(await productsOf(channelId)).toEqual([
      { ...day2, name: '1/48', topDurationMinutes: 60 },
      { ...day3, name: '1/72', topDurationMinutes: 60 },
    ]);
  });

  it('never changes the hours of an ad that is already sold, also when it runs again', async () => {
    const { id: channelId } = await channel('deals');
    const day2 = await product(channelId, '2/48');
    const day3 = await product(channelId, '3/72');
    const sale = await prisma.telegramAdSale.create({
      data: { workspaceId, advertiserName: 'A', settlementCurrency: 'USD' },
    });
    const cases: Prisma.TelegramAdSalePlacementUncheckedUpdateInput[] = [
      ...(
        [
          'DRAFT',
          'RESERVED',
          'SCHEDULED',
          'PUBLISHED',
          'COMPLETED',
          'CANCELLED',
          'MISSED',
        ] as const
      ).map((status) => ({ status })),
      {
        status: 'RESERVED',
        telegramAdProductId: day3.id,
        topDurationMinutesSnapshot: 180,
        feedDurationHoursSnapshot: 72,
      },
      { status: 'RESERVED', telegramAdProductId: null },
    ];
    for (const data of cases) {
      const { id } = await placement(sale.id, channelId, day2.id);
      await prisma.telegramAdSalePlacement.update({ where: { id }, data });
    }
    const sold = () =>
      prisma.telegramAdSalePlacement.findMany({
        where: { workspaceId },
        orderBy: { id: 'asc' },
      });
    const before = await sold();

    await client.query(migration);
    expect(await sold()).toEqual(before);
    await client.query(migration);
    expect(await sold()).toEqual(before);
    expect((await productsOf(channelId)).map((item) => item.name)).toEqual([
      '1/48',
      '1/72',
    ]);
  });

  it('neither waits for a publication nor holds one up', async () => {
    const { id: channelId } = await channel('publication');
    const { id: productId } = await product(channelId, '2/48');
    const sale = await prisma.telegramAdSale.create({
      data: { workspaceId, advertiserName: 'P', settlementCurrency: 'USD' },
    });
    const ads = [
      await placement(sale.id, channelId, productId),
      await placement(sale.id, channelId, productId),
    ];
    const publication = new Client({ connectionString: url });
    await publication.connect();
    const publish = (id: string) =>
      publication.query(
        `UPDATE "TelegramAdSalePlacement"
         SET "status" = 'PUBLISHED', "publishedAt" = now() WHERE "id" = $1`,
        [id],
      );
    try {
      await publication.query("SET lock_timeout = '1s'");
      await publication.query('BEGIN');
      await publish(ads[0].id);
      // Everything is written, nothing is committed: the longest hold there is.
      const commit = migration.lastIndexOf('COMMIT;');
      expect(commit).toBeGreaterThan(0);
      await client.query(migration.slice(0, commit));
      await publish(ads[1].id);
      await publication.query('COMMIT');
    } finally {
      await client.query('COMMIT');
      await publication.end();
    }
    await expect(
      prisma.telegramAdSalePlacement.findMany({
        where: { id: { in: ads.map(({ id }) => id) } },
        select: { status: true, topDurationMinutesSnapshot: true },
      }),
    ).resolves.toEqual(
      ads.map(() => ({ status: 'PUBLISHED', topDurationMinutesSnapshot: 120 })),
    );
  });

  it('changes nothing at all when it cannot get a lock in time', async () => {
    const { id: channelId } = await channel('locked');
    await product(channelId, '2/48');
    const busy = await product(channelId, '3/72');
    const before = await productsOf(channelId);
    const editor = new Client({ connectionString: url });
    await editor.connect();
    try {
      await editor.query('BEGIN');
      await editor.query(
        'SELECT 1 FROM "TelegramAdProduct" WHERE "id" = $1 FOR UPDATE',
        [busy.id],
      );
      await expect(client.query(migration)).rejects.toThrow('lock timeout');
      await client.query('ROLLBACK');
    } finally {
      await editor.end();
    }
    expect(await productsOf(channelId)).toEqual(before);
  }, 20_000);

  it('only takes the old format off sale when the channel already has the new one', async () => {
    const { id: channelId } = await channel('both names');
    const former = await product(channelId, '2/48', { defaultFixedPrice: 150 });
    const renamed = await product(channelId, '1/48', {
      defaultFixedPrice: 170,
    });
    const sale = await prisma.telegramAdSale.create({
      data: { workspaceId, advertiserName: 'B', settlementCurrency: 'USD' },
    });
    const deal = await placement(sale.id, channelId, former.id);
    const snapshot = await prisma.telegramAdPriceSnapshot.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        telegramAdProductId: former.id,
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

    await client.query(migration);

    expect(await productsOf(channelId)).toEqual([
      renamed,
      { ...former, isActive: false, topDurationMinutes: 60 },
    ]);
    await expect(
      prisma.telegramAdSalePlacement.findUnique({ where: { id: deal.id } }),
    ).resolves.toMatchObject({ telegramAdProductId: former.id });
    await expect(
      prisma.telegramAdPriceSnapshot.findUnique({ where: { id: snapshot.id } }),
    ).resolves.toEqual(snapshot);
  });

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

  it('does not move a price or a label to a separate format of the same channel', async () => {
    const [both, single] = await Promise.all([channel('two'), channel('one')]);
    await product(both.id, '2/48', { defaultFixedPrice: 100 });
    await product(both.id, '1/48', { defaultFixedPrice: 200 });
    await product(single.id, '2/48', { defaultFixedPrice: 100 });
    const network = await prisma.telegramChannelNetwork.create({
      data: {
        workspaceId,
        name: 'ZZ',
        channels: { create: { workspaceId, telegramChannelId: both.id } },
      },
    });
    const template = (
      data: Partial<Prisma.TelegramChannelMessageTemplateUncheckedCreateInput>,
    ) =>
      prisma.telegramChannelMessageTemplate.create({
        data: {
          workspaceId,
          bodyTemplate: 'x',
          excludedProductNames: ['2/48', '3/72'],
          productNameOverrides: { '2/48': 'Дві доби' },
          bundleBasePriceOverrides: { '2/48': '100', '3/72': '300' },
          ...data,
        },
      });
    const separate = await Promise.all([
      template({ channelIds: [both.id, single.id] }),
      template({ scopeMode: 'NETWORK', networkId: network.id }),
      template({ scopeMode: 'NETWORK' }),
    ]);
    const alone = await template({ channelIds: [single.id] });

    await client.query(migration);

    const stored = (id: string) =>
      prisma.telegramChannelMessageTemplate.findUnique({ where: { id } });
    for (const before of separate)
      await expect(stored(before.id)).resolves.toEqual({
        ...before,
        excludedProductNames: ['2/48', '1/72'],
        bundleBasePriceOverrides: { '2/48': '100', '1/72': '300' },
      });
    await expect(stored(alone.id)).resolves.toEqual({
      ...alone,
      excludedProductNames: ['1/48', '1/72'],
      productNameOverrides: { '1/48': 'Дві доби' },
      bundleBasePriceOverrides: { '1/48': '100', '1/72': '300' },
    });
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
