import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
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
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url }),
    });
    workspaceId = (await prisma.workspace.create({ data: { name: 'ZZ 9849' } }))
      .id;
  });

  afterAll(async () => {
    await prisma?.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma?.user.deleteMany({
      where: { email: `zz-9849-${workspaceId}@example.test` },
    });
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

  it('gives the new hour only to ads that are still ahead', async () => {
    const { id: channelId } = await channel('deals');
    const { id: productId } = await product(channelId, '2/48');
    const sale = await prisma.telegramAdSale.create({
      data: { workspaceId, advertiserName: 'A', settlementCurrency: 'USD' },
    });
    const member = await prisma.workspaceMember.create({
      data: {
        workspace: { connect: { id: workspaceId } },
        role: 'owner',
        user: {
          create: {
            email: `zz-9849-${workspaceId}@example.test`,
            name: 'ZZ',
            passwordHash: 'x',
          },
        },
      },
    });
    const hour = 3_600_000;
    const ahead = new Date(Date.now() + hour);
    const past = new Date(Date.now() - hour);
    const post = (data: { status: 'SCHEDULED' | 'PUBLISHED' }) =>
      prisma.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          title: 'x',
          assignedMemberId: member.id,
          ...data,
        },
      });
    const [scheduledPost, publishedPost, telegramPost] = await Promise.all([
      post({ status: 'SCHEDULED' }),
      post({ status: 'PUBLISHED' }),
      prisma.telegramPost.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          telegramMessageId: '1',
          postDate: past,
        },
      }),
    ]);
    const cases: Array<
      [number, Prisma.TelegramAdSalePlacementUncheckedUpdateInput]
    > = [
      [60, { status: 'RESERVED', scheduledAt: ahead }],
      [60, { status: 'SCHEDULED', managedPostId: scheduledPost.id }],
      // Production has 140 of these: already out, but still RESERVED.
      [120, { status: 'RESERVED', scheduledAt: past }],
      [120, { status: 'RESERVED', publishedAt: past }],
      [120, { status: 'RESERVED', managedPostId: publishedPost.id }],
      [120, { status: 'RESERVED', telegramPostId: telegramPost.id }],
      [120, { status: 'PUBLISHED' }],
      [120, { status: 'COMPLETED' }],
      [120, { status: 'CANCELLED' }],
      [120, { status: 'SCHEDULED', feedDurationHoursSnapshot: 24 }],
    ];
    const placed = await Promise.all(
      cases.map(async ([, data]) => {
        const { id } = await placement(sale.id, channelId, productId);
        return prisma.telegramAdSalePlacement.update({
          where: { id },
          data: { scheduledAt: ahead, ...data },
        });
      }),
    );

    // "scheduledAt" is UTC; the session's own time zone must not matter.
    for (const zone of ['America/New_York', 'Asia/Tokyo']) {
      await client.query(`SET TIME ZONE '${zone}'`);
      await client.query(migration);
    }

    for (const [index, before] of placed.entries()) {
      await expect(
        prisma.telegramAdSalePlacement.findUnique({ where: { id: before.id } }),
      ).resolves.toEqual({
        ...before,
        topDurationMinutesSnapshot: cases[index][0],
      });
    }
  });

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
      { ...former, isActive: false },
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
