import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { createManagedPostFromPlacement } from './telegram-ad-sales-placement-editing';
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
  const move = (
    placement: Parameters<typeof moveManagedPostToFormat>[1],
    postId?: string,
  ) =>
    prisma.$transaction((tx) =>
      moveManagedPostToFormat(tx, placement, format, postId),
    );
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

  it('never changes the removal time of a post of another workspace or channel', async () => {
    const { placement } = await scheduled();
    const foreign = await prisma.workspace.create({
      data: { name: 'ZZ 9884 foreign' },
    });
    try {
      const { id: foreignMemberId } = await prisma.workspaceMember.create({
        data: {
          workspace: { connect: { id: foreign.id } },
          role: 'owner',
          user: { connect: { email: `zz-9884-${workspaceId}@example.test` } },
        },
      });
      const [strange, neighbour] = await Promise.all(
        [foreign.id, workspaceId].map((owner) =>
          prisma.telegramChannel.create({
            data: { workspaceId: owner, title: 'other' },
          }),
        ),
      );
      for (const channel of [strange, neighbour]) {
        const post = await prisma.telegramManagedPost.create({
          data: {
            workspaceId: channel.workspaceId,
            telegramChannelId: channel.id,
            title: 'x',
            assignedMemberId:
              channel === strange ? foreignMemberId : assignedMemberId,
            status: 'SCHEDULED',
            deleteAfterHours: 24,
          },
        });
        await expect(move(placement, post.id)).rejects.toThrow(
          'before the ad is published',
        );
        await expect(stored(post.id)).resolves.toEqual(post);
      }
    } finally {
      await prisma.telegramManagedPost.deleteMany({
        where: { workspaceId: foreign.id },
      });
      await prisma.workspace.delete({ where: { id: foreign.id } });
    }
  });

  it('does not link a post made with the old removal time when the format changed meanwhile', async () => {
    const { placement } = await scheduled(
      {},
      { managedPostId: null, status: 'RESERVED', deleteAfterHoursSnapshot: 24 },
    );
    const create = (meanwhile?: () => Promise<unknown>) =>
      createManagedPostFromPlacement(
        {
          workspace: () => Promise.resolve(workspaceId),
          getSaleDetails: () =>
            prisma.telegramAdSale.findUniqueOrThrow({
              where: { id: telegramAdSaleId },
              include: { placements: true },
            }),
          telegramPostGroupsService: {
            ensureAdvertiseSystemGroup: () => Promise.resolve({ id: 'x' }),
          },
          telegramManagedPostCommandService: {
            createManagedPost: async (
              _userId: string,
              _channelId: string,
              dto: { title: string; deleteAfterHours: number | null },
              options: {
                onCreated: (tx: unknown, postId: string) => Promise<void>;
              },
            ) => {
              await meanwhile?.();
              return prisma.$transaction(async (tx) => {
                const post = await tx.telegramManagedPost.create({
                  data: {
                    workspaceId,
                    telegramChannelId,
                    assignedMemberId,
                    title: dto.title,
                    deleteAfterHours: dto.deleteAfterHours,
                  },
                });
                await options.onCreated(tx, post.id);
                return post;
              });
            },
          },
        } as never,
        'user',
        telegramAdSaleId,
        placement.id,
        { title: `race ${placement.id}` },
      );
    const posts = () =>
      prisma.telegramManagedPost.findMany({
        where: { title: `race ${placement.id}` },
        select: { id: true, deleteAfterHours: true },
      });

    await expect(
      create(() =>
        prisma.telegramAdSalePlacement.update({
          where: { id: placement.id },
          data: format,
        }),
      ),
    ).rejects.toThrow('another format meanwhile');
    await expect(posts()).resolves.toEqual([]);

    const post = await create();
    await expect(posts()).resolves.toEqual([
      { id: post.id, deleteAfterHours: 48 },
    ]);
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
