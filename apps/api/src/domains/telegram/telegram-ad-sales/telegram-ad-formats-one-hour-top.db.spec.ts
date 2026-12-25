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
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url }),
    });
    workspaceId = (await prisma.workspace.create({ data: { name: 'ZZ 9849' } }))
      .id;
  });

  afterAll(async () => {
    await prisma?.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma?.user.deleteMany({
      where: { email: { endsWith: `${workspaceId}@example.test` } },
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
    const weekend = await prisma.telegramAdProduct.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        name: 'Weekend',
        topDurationMinutes: 120,
        feedDurationHours: 48,
        deleteAfterHours: 48,
        defaultPricingMode: 'FIXED',
        currency: 'USD',
      },
    });
    const [sale, cancelledSale] = await Promise.all(
      (['RESERVED', 'CANCELLED'] as const).map((status) =>
        prisma.telegramAdSale.create({
          data: {
            workspaceId,
            advertiserName: 'A',
            settlementCurrency: 'USD',
            status,
          },
        }),
      ),
    );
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
    const post = (
      data: Partial<Prisma.TelegramManagedPostUncheckedCreateInput>,
    ) =>
      prisma.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          title: 'x',
          assignedMemberId: member.id,
          status: 'SCHEDULED',
          ...data,
        },
      });
    const sendOperation = (status: string) => ({
      create: {
        workspaceId,
        channelId,
        sourceType: 'BOT' as const,
        sourceId: 'x',
        ordinal: 0,
        payloadHash: 'x',
        status,
      },
    });
    const aheadPosts = await Promise.all([
      post({ telegramRemoteStatus: 'SCHEDULED' }),
      post({ deliveryClaimOwner: 'x', deliveryClaimExpiresAt: past }),
      post({ sendOperations: sendOperation('READY') }),
    ]);
    // The placement itself does not show any of these yet.
    const startedPosts = await Promise.all([
      post({ status: 'PUBLISHING' }),
      post({ status: 'FAILED' }),
      post({ telegramRemoteStatus: 'PUBLISHED' }),
      post({ telegramRemoteStatus: 'UNKNOWN' }),
      post({ telegramMessageIds: ['7'] }),
      post({ scheduledAt: new Date(Date.now() + 5 * 60_000) }),
      post({ deliveryClaimOwner: 'x', deliveryClaimExpiresAt: ahead }),
      post({ sendOperations: sendOperation('STARTED') }),
      post({ sendOperations: sendOperation('UNKNOWN') }),
    ]);
    const [publishedPost, telegramPost] = await Promise.all([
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
      [60, { status: 'RESERVED', scheduledAt: ahead, agreedPrice: 90 }],
      ...aheadPosts.map(
        ({
          id,
        }): [number, Prisma.TelegramAdSalePlacementUncheckedUpdateInput] => [
          60,
          { status: 'SCHEDULED', managedPostId: id },
        ],
      ),
      ...startedPosts.map(
        ({
          id,
        }): [number, Prisma.TelegramAdSalePlacementUncheckedUpdateInput] => [
          120,
          { status: 'SCHEDULED', managedPostId: id },
        ],
      ),
      // Sold in another format, or in none: these hours are not 2/48.
      [120, { status: 'RESERVED', telegramAdProductId: weekend.id }],
      [120, { status: 'RESERVED', telegramAdProductId: null }],
      [120, { status: 'RESERVED', isPermanentSnapshot: true }],
      // Production has 140 of these: already out, but still RESERVED.
      [120, { status: 'RESERVED', scheduledAt: past }],
      [120, { status: 'RESERVED', publishedAt: past }],
      [120, { status: 'RESERVED', managedPostId: publishedPost.id }],
      [120, { status: 'RESERVED', telegramPostId: telegramPost.id }],
      [120, { status: 'PUBLISHED' }],
      [120, { status: 'COMPLETED' }],
      [120, { status: 'CANCELLED' }],
      [120, { status: 'MISSED' }],
      [120, { status: 'RESERVED', deletedAt: past }],
      [120, { status: 'RESERVED', completedAt: past }],
      [120, { status: 'RESERVED', telegramAdSaleId: cancelledSale.id }],
      [
        120,
        { status: 'RESERVED', scheduledAt: new Date(Date.now() + 600_000) },
      ],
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
    await client.query("SET TIME ZONE 'America/New_York'");
    await client.query(migration);

    for (const [index, before] of placed.entries()) {
      await expect(
        prisma.telegramAdSalePlacement.findUnique({ where: { id: before.id } }),
      ).resolves.toEqual({
        ...before,
        topDurationMinutesSnapshot: cases[index][0],
      });
    }
    await expect(
      prisma.telegramAdProduct.findUnique({ where: { id: weekend.id } }),
    ).resolves.toEqual(weekend);
  });

  it('leaves 2/48 that people choose after the migration alone when it runs again', async () => {
    const { id: channelId } = await channel('chosen later');
    const { id: productId } = await product(channelId, '2/48');
    // This channel has both names, so its old product keeps the name 2/48.
    const { id: bothId } = await channel('chosen later, both names');
    const { id: separateId } = await product(bothId, '2/48');
    await product(bothId, '1/48');
    const sale = await prisma.telegramAdSale.create({
      data: { workspaceId, advertiserName: 'C', settlementCurrency: 'USD' },
    });
    const old = await Promise.all([
      placement(sale.id, channelId, productId),
      placement(sale.id, bothId, separateId),
    ]);
    const tops = async (ids: string[]) =>
      (
        await prisma.telegramAdSalePlacement.findMany({
          where: { id: { in: ids } },
        })
      ).map((row) => row.topDurationMinutesSnapshot);
    await client.query("SET TIME ZONE 'Asia/Tokyo'");
    await client.query(migration);
    expect(await tops(old.map(({ id }) => id))).toEqual([60, 60]);
    // A new sale of 2/48: the channel's 1/48 with 120 minutes on the placement.
    const chosen = await placement(sale.id, channelId, productId);
    // Old sales the owner moved back to 2/48.
    await prisma.telegramAdSalePlacement.updateMany({
      where: { id: { in: old.map(({ id }) => id) } },
      data: { topDurationMinutesSnapshot: 120 },
    });
    const products = await productsOf(channelId);

    await client.query(migration);
    await client.query(migration);

    expect(await tops([...old, chosen].map(({ id }) => id))).toEqual([
      120, 120, 120,
    ]);
    expect(await productsOf(channelId)).toEqual(products);
    expect(products.map((item) => item.name)).toEqual(['1/48']);
  });

  it('does not wait for a publication that is being written and leaves its ad alone', async () => {
    const { id: channelId } = await channel('publication');
    const { id: productId } = await product(channelId, '2/48');
    const sale = await prisma.telegramAdSale.create({
      data: { workspaceId, advertiserName: 'P', settlementCurrency: 'USD' },
    });
    const publishing = await placement(sale.id, channelId, productId);
    const waiting = await placement(sale.id, channelId, productId);
    const publication = new Client({ connectionString: url });
    await publication.connect();
    try {
      await publication.query('BEGIN');
      await publication.query(
        `UPDATE "TelegramAdSalePlacement"
         SET "status" = 'PUBLISHED', "publishedAt" = now() WHERE "id" = $1`,
        [publishing.id],
      );
      const startedAt = Date.now();
      await client.query(migration);
      expect(Date.now() - startedAt).toBeLessThan(4_000);
      await publication.query('COMMIT');
    } finally {
      await publication.end();
    }

    const top = async (id: string) =>
      prisma.telegramAdSalePlacement.findUnique({
        where: { id },
        select: { status: true, topDurationMinutesSnapshot: true },
      });
    await expect(top(publishing.id)).resolves.toEqual({
      status: 'PUBLISHED',
      topDurationMinutesSnapshot: 120,
    });
    await expect(top(waiting.id)).resolves.toMatchObject({
      topDurationMinutesSnapshot: 60,
    });
  });

  it('never holds up a claim taken while it runs, and changes nothing the claim or the deletion uses', async () => {
    const { id: channelId } = await channel('claimed meanwhile');
    const { id: productId } = await product(channelId, '2/48');
    const sale = await prisma.telegramAdSale.create({
      data: { workspaceId, advertiserName: 'M', settlementCurrency: 'USD' },
    });
    const { id: assignedMemberId } = await prisma.workspaceMember.create({
      data: {
        workspace: { connect: { id: workspaceId } },
        role: 'owner',
        user: {
          create: {
            email: `zz-9849-claim-${workspaceId}@example.test`,
            name: 'ZZ',
            passwordHash: 'x',
          },
        },
      },
    });
    const post = await prisma.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        title: 'x',
        assignedMemberId,
        status: 'SCHEDULED',
        deleteAfterHours: 48,
      },
    });
    const ad = await placement(sale.id, channelId, productId);
    const before = await prisma.telegramAdSalePlacement.update({
      where: { id: ad.id },
      data: {
        status: 'SCHEDULED',
        managedPostId: post.id,
        deleteAfterHoursSnapshot: 48,
      },
    });
    const sender = new Client({ connectionString: url });
    await sender.connect();
    try {
      // Everything is written, nothing is committed: the longest hold there is.
      const commit = migration.lastIndexOf('COMMIT;');
      expect(commit).toBeGreaterThan(0);
      await client.query(migration.slice(0, commit));
      await sender.query("SET lock_timeout = '1s'");
      const claimed = await sender.query(
        `UPDATE "TelegramManagedPost"
         SET "status" = 'PUBLISHING', "deliveryClaimOwner" = 'sender',
             "deliveryClaimExpiresAt" = now() + interval '1 hour'
         WHERE "id" = $1 AND "deliveryClaimOwner" IS NULL`,
        [post.id],
      );
      expect(claimed.rowCount).toBe(1);
    } finally {
      await client.query('COMMIT');
      await sender.end();
    }

    await expect(
      prisma.telegramManagedPost.findUnique({
        where: { id: post.id },
        select: {
          status: true,
          deliveryClaimOwner: true,
          deleteAfterHours: true,
        },
      }),
    ).resolves.toEqual({
      status: 'PUBLISHING',
      deliveryClaimOwner: 'sender',
      deleteAfterHours: 48,
    });
    await expect(
      prisma.telegramAdSalePlacement.findUnique({ where: { id: ad.id } }),
    ).resolves.toEqual({ ...before, topDurationMinutesSnapshot: 60 });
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
