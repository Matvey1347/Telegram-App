import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { moveManagedPostToFormat } from './telegram-ad-sales-placement-format';

/**
 * Real-PostgreSQL proof of task 9884. Runs only when R9884_DATABASE_URL points
 * to a disposable LOCAL database with the schema applied; skipped otherwise.
 */
const url = process.env.R9884_DATABASE_URL;
const run = url ? describe : describe.skip;
const format = { deleteAfterHoursSnapshot: 48, isPermanentSnapshot: false };

run('format of an unpublished placement (real Postgres)', () => {
  let prisma: PrismaClient;
  let workspaceId: string;
  let telegramChannelId: string;
  let telegramAdSaleId: string;
  let assignedMemberId: string;

  const scheduled = async (
    postData: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
    data: Partial<Prisma.TelegramAdSalePlacementUncheckedCreateInput> = {},
  ) => {
    const post = await prisma.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId,
        title: 'x',
        assignedMemberId,
        status: 'SCHEDULED',
        deleteAfterHours: 24,
        ...postData,
      },
    });
    const placement = await prisma.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId,
        telegramChannelId,
        managedPostId: post.id,
        status: 'SCHEDULED',
        scheduledAt: new Date(Date.now() + 3_600_000),
        timezone: 'Europe/Kyiv',
        pricingMode: 'MANUAL',
        expectedViews: 0,
        recommendedPrice: 10,
        minimumPrice: 5,
        agreedPrice: 200,
        currency: 'USD',
        ...data,
      },
    });
    return { post, placement };
  };
  const move = (placement: { id: string; managedPostId: string | null }) =>
    prisma.$transaction((tx) => moveManagedPostToFormat(tx, placement, format));
  const stored = (id: string) =>
    prisma.telegramManagedPost.findUnique({ where: { id } });

  beforeAll(async () => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url }),
    });
    workspaceId = (await prisma.workspace.create({ data: { name: 'ZZ 9884' } }))
      .id;
    telegramChannelId = (
      await prisma.telegramChannel.create({
        data: { workspaceId, title: 'formats' },
      })
    ).id;
    telegramAdSaleId = (
      await prisma.telegramAdSale.create({
        data: { workspaceId, advertiserName: 'A', settlementCurrency: 'USD' },
      })
    ).id;
    assignedMemberId = (
      await prisma.workspaceMember.create({
        data: {
          workspace: { connect: { id: workspaceId } },
          role: 'owner',
          user: {
            create: {
              email: `zz-9884-${workspaceId}@example.test`,
              name: 'ZZ',
              passwordHash: 'x',
            },
          },
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma?.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma?.user.deleteMany({
      where: { email: `zz-9884-${workspaceId}@example.test` },
    });
    await prisma?.$disconnect();
  });

  it.each<[string, Partial<Prisma.TelegramManagedPostUncheckedCreateInput>]>([
    ['scheduled in Telegram', { telegramRemoteStatus: 'SCHEDULED' }],
    ['a draft', { status: 'DRAFT' }],
    [
      'left by an expired claim',
      {
        deliveryClaimOwner: 'x',
        deliveryClaimExpiresAt: new Date(Date.now() - 60_000),
      },
    ],
  ])(
    'moves the removal time of a post that is %s and nothing else',
    async (_case, data) => {
      const { post, placement } = await scheduled(data);
      await move(placement);
      await expect(stored(post.id)).resolves.toEqual({
        ...post,
        deleteAfterHours: 48,
      });
    },
  );

  it.each<[string, Partial<Prisma.TelegramManagedPostUncheckedCreateInput>]>([
    ['publishing', { status: 'PUBLISHING' }],
    ['published', { status: 'PUBLISHED' }],
    ['already in Telegram', { telegramMessageIds: ['7'] }],
    [
      'claimed by a publication',
      {
        deliveryClaimOwner: 'x',
        deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
      },
    ],
    [
      'sent with an unknown outcome',
      {
        status: 'FAILED',
        sendOperations: {
          create: {
            workspaceId: 'x',
            channelId: 'x',
            sourceType: 'BOT',
            sourceId: 'x',
            ordinal: 0,
            payloadHash: 'x',
            status: 'UNKNOWN',
          },
        },
      },
    ],
  ])('refuses a post that is %s', async (_case, data) => {
    const { post, placement } = await scheduled(data);
    await expect(move(placement)).rejects.toThrow('before the ad is published');
    await expect(stored(post.id)).resolves.toEqual(post);
  });

  it.each(['TelegramManagedPost', 'TelegramAdSalePlacement'])(
    'does not wait for a publication that is writing %s',
    async (table) => {
      const { post, placement } = await scheduled();
      const publication = new Client({ connectionString: url });
      await publication.connect();
      try {
        await publication.query('BEGIN');
        await publication.query(
          `UPDATE "${table}" SET "publishedAt" = now() WHERE "id" = $1`,
          [table === 'TelegramManagedPost' ? post.id : placement.id],
        );
        const startedAt = Date.now();
        await expect(move(placement)).rejects.toThrow(
          'before the ad is published',
        );
        expect(Date.now() - startedAt).toBeLessThan(2_000);
        await publication.query('ROLLBACK');
      } finally {
        await publication.end();
      }
      await move(placement);
      await expect(stored(post.id)).resolves.toMatchObject({
        deleteAfterHours: 48,
      });
    },
  );
});
