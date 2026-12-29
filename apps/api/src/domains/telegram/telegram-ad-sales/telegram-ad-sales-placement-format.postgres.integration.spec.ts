import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';
import { TelegramManagedPostIdentityService } from '../telegram-channels/telegram-managed-post-identity.service';
import {
  createManagedPostFromPlacement,
  updatePlacement,
} from './telegram-ad-sales-placement-editing';
import { moveManagedPostToFormat } from './telegram-ad-sales-placement-format';

/** Real-PostgreSQL proof of task 9884. */
const url = resolveAdSalesTestDatabaseUrl(process.env);
const run = url ? describe : describe.skip;
const format = { deleteAfterHoursSnapshot: 48, isPermanentSnapshot: false };

run('format of an unpublished placement (real Postgres)', () => {
  let prisma: PrismaClient;
  let workspaceId: string;
  let telegramChannelId: string;
  let telegramAdSaleId: string;
  let assignedMemberId: string;

  /** A post no ad has: only such a post can replace the post of an ad. */
  const unsold = (
    postData: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
  ) =>
    prisma.telegramManagedPost.create({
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
  const scheduled = async (
    postData: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
    data: Partial<Prisma.TelegramAdSalePlacementUncheckedCreateInput> = {},
  ) => {
    const post = await unsold(postData);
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
    terms: Parameters<typeof moveManagedPostToFormat>[2] = format,
  ) =>
    prisma.$transaction((tx) => moveManagedPostToFormat(tx, placement, terms));
  /** The whole edit; `meanwhile` runs after the edit has read the placement. */
  const edit = (
    placementId: string,
    dto: Parameters<typeof updatePlacement>[4],
    meanwhile?: () => Promise<unknown>,
    scheduleManagedPost: jest.Mock = jest.fn().mockResolvedValue(undefined),
  ) =>
    updatePlacement(
      {
        workspace: () => Promise.resolve(workspaceId),
        ensurePlacementBelongsToSale: async () => {
          const read = await prisma.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: placementId },
            include: { managedPost: true },
          });
          await meanwhile?.();
          return read;
        },
        prisma,
        telegramManagedPostPublicationService: { scheduleManagedPost },
        invalidateAvailabilityCache: () => undefined,
        mapPlacement: (row: object) => row,
      } as never,
      'user',
      telegramAdSaleId,
      placementId,
      dto,
    );
  const stored = (id: string) =>
    prisma.telegramManagedPost.findUnique({ where: { id } });

  beforeAll(async () => {
    prisma = testPrismaClient({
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
    // The hours on top alone are the format too.
    await expect(
      edit(placement.id, { topDurationMinutes: 60 }),
    ).rejects.toThrow('before the ad is published');
    await expect(
      prisma.telegramAdSalePlacement.findUnique({
        where: { id: placement.id },
      }),
    ).resolves.toEqual(placement);
  });

  it('keeps the removal time of the post when only the hours on top change', async () => {
    const { post, placement } = await scheduled(
      { deleteAfterHours: 72 },
      { topDurationMinutesSnapshot: 120, deleteAfterHoursSnapshot: 72 },
    );
    await expect(
      edit(placement.id, { topDurationMinutes: 60 }),
    ).resolves.toMatchObject({
      topDurationMinutesSnapshot: 60,
      deleteAfterHoursSnapshot: 72,
    });
    await expect(stored(post.id)).resolves.toEqual(post);
  });

  it.each([
    ['alone', {}],
    ['together with the price', { agreedPrice: 150 }],
  ])(
    'refuses a late change of the hours on top %s after another format was saved',
    async (_case, price) => {
      const [a, b] = await Promise.all(
        [24, 48].map((hours) =>
          prisma.telegramAdProduct.create({
            data: {
              workspaceId,
              telegramChannelId,
              name: `${_case} ${hours}`,
              topDurationMinutes: 60,
              feedDurationHours: hours,
              deleteAfterHours: hours,
              defaultPricingMode: 'CPM',
              currency: 'USD',
            },
          }),
        ),
      );
      const { post, placement } = await scheduled(
        {},
        {
          telegramAdProductId: a.id,
          topDurationMinutesSnapshot: 60,
          feedDurationHoursSnapshot: 24,
          deleteAfterHoursSnapshot: 24,
        },
      );
      await expect(
        edit(placement.id, { topDurationMinutes: 120, ...price }, () =>
          edit(placement.id, { telegramAdProductId: b.id }),
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        prisma.telegramAdSalePlacement.findUnique({
          where: { id: placement.id },
        }),
      ).resolves.toMatchObject({
        telegramAdProductId: b.id,
        topDurationMinutesSnapshot: 60,
        feedDurationHoursSnapshot: 48,
        deleteAfterHoursSnapshot: 48,
        agreedPrice: placement.agreedPrice,
      });
      await expect(stored(post.id)).resolves.toMatchObject({
        deleteAfterHours: 48,
      });
    },
  );

  it.each([
    ['48 hours', format, 48],
    [
      'no auto-delete',
      { deleteAfterHoursSnapshot: null, isPermanentSnapshot: true },
      null,
    ],
  ])(
    'counts the deletion of a natively published post from the format saved during its check: %s',
    async (name, terms, hours) => {
      const { post, placement } = await scheduled({
        text: `Reconciled ad ${name}`,
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramRemoteStatus: 'SCHEDULED',
        telegramScheduledMessageIds: ['5'],
        scheduledAt: new Date(Date.now() - 60_000),
      });
      const messages = [
        {
          id: String(900 + (hours ?? 0)),
          text: post.text,
          date: post.scheduledAt!.toISOString(),
          hasMedia: false,
          groupedId: null,
        },
      ];
      const result = await new TelegramManagedPostIdentityService(
        prisma as never,
      ).reconcile({
        workspaceId,
        postId: post.id,
        explicit: true,
        loadRemote: async () => {
          await move(placement, terms);
          return { published: messages, recentPublished: messages } as never;
        },
        repairDependants: () => Promise.resolve(),
      });
      expect(result).toMatchObject({ verified: 1, skipped: 0 });
      const saved = (await stored(post.id))!;
      expect(saved).toMatchObject({
        status: 'PUBLISHED',
        deleteAfterHours: hours,
      });
      expect(saved.deleteAt).toEqual(
        hours && new Date(saved.publishedAt!.getTime() + hours * 3_600_000),
      );
    },
  );

  const later = new Date(Date.now() + 7_200_000);
  const nextTime = { scheduledAt: later.toISOString() };
  const nextFormat = { telegramAdProductId: null, feedDurationHours: 48 };
  const linked = (id: string) =>
    prisma.telegramAdSalePlacement.findUniqueOrThrow({ where: { id } });

  it.each([
    ['a time', nextTime, 24],
    ['a format and a time', { ...nextFormat, ...nextTime }, 48],
    ['a format', nextFormat, 48],
  ])(
    'gives %s to the post that replaces the old one and leaves the old one alone',
    async (_case, dto, hours) => {
      const { post: old, placement } = await scheduled();
      const post = await unsold({ scheduledAt: later });
      if ('scheduledAt' in dto)
        await prisma.telegramManagedPost.update({
          where: { id: post.id },
          data: { scheduledAt: new Date() },
        });
      const schedule = jest.fn().mockResolvedValue(undefined);
      await edit(
        placement.id,
        { managedPostId: post.id, ...dto },
        undefined,
        schedule,
      );
      expect(schedule.mock.calls).toEqual(
        'scheduledAt' in dto
          ? [['user', telegramChannelId, post.id, nextTime]]
          : [],
      );
      await expect(stored(old.id)).resolves.toEqual(old);
      await expect(stored(post.id)).resolves.toMatchObject({
        deleteAfterHours: hours,
      });
      await expect(linked(placement.id)).resolves.toMatchObject({
        managedPostId: post.id,
        scheduledAt: 'scheduledAt' in dto ? later : placement.scheduledAt,
      });
    },
  );

  const sold24 = {
    feedDurationHoursSnapshot: 24,
    deleteAfterHoursSnapshot: 24,
  };
  const permanent = { isPermanentSnapshot: true };
  it.each<
    [
      string,
      Partial<Prisma.TelegramAdSalePlacementUncheckedCreateInput>,
      Parameters<typeof updatePlacement>[4],
      number | null,
    ]
  >([
    ['24 hours, with a new time', sold24, nextTime, 24],
    ['24 hours, the link alone', sold24, {}, 24],
    ['24 hours, with a new price', sold24, { agreedPrice: 150 }, 24],
    [
      '24 hours, with other hours on top',
      { ...sold24, topDurationMinutesSnapshot: 120 },
      { topDurationMinutes: 60 },
      24,
    ],
    ['no auto-delete, with a new time', permanent, nextTime, null],
    ['no auto-delete, the link alone', permanent, {}, null],
    [
      'the format of the same edit',
      sold24,
      { telegramAdProductId: null, feedDurationHours: 72, ...nextTime },
      72,
    ],
    ['its own hours when none were sold', {}, {}, 48],
  ])(
    'removes the post that replaces the old one after %s',
    async (_case, terms, dto, hours) => {
      const { post: old, placement } = await scheduled({}, terms);
      const post = await unsold({ deleteAfterHours: 48 });
      await edit(placement.id, { managedPostId: post.id, ...dto });
      await expect(stored(post.id)).resolves.toEqual({
        ...post,
        deleteAfterHours: hours,
      });
      await expect(stored(old.id)).resolves.toEqual(old);
      await expect(linked(placement.id)).resolves.toMatchObject({
        managedPostId: post.id,
      });
    },
  );

  it('moves the sold removal time to the newly linked post and leaves the old post alone', async () => {
    const out = {
      status: 'PUBLISHED' as const,
      publishedAt: new Date(),
      deleteAfterHours: 48,
      deleteAt: later,
    };
    // A published post is linked to an ad that is not marked as published yet.
    const { placement } = await scheduled({}, sold24);
    const post = await unsold(out);
    await edit(placement.id, { managedPostId: post.id });
    await expect(stored(post.id)).resolves.toMatchObject({
      deleteAfterHours: 24,
      deleteAt: new Date(post.publishedAt!.getTime() + 24 * 3_600_000),
    });
    // The ad is out, and its link is corrected.
    const { post: old, placement: publishedPlacement } = await scheduled(out, {
      ...sold24,
      status: 'PUBLISHED',
      publishedAt: new Date(),
    });
    const other = await unsold({ deleteAfterHours: 48 });
    await edit(publishedPlacement.id, { managedPostId: other.id });
    await expect(stored(old.id)).resolves.toEqual(old);
    await expect(stored(other.id)).resolves.toMatchObject({
      deleteAfterHours: 24,
    });
    await expect(linked(publishedPlacement.id)).resolves.toMatchObject({
      managedPostId: other.id,
    });
  });

  it.each([
    ['the old post', 'old'],
    ['the new post', 'new'],
  ])(
    'neither links nor moves another post while %s is being sent',
    async (_case, busy) => {
      const claim = {
        deliveryClaimOwner: 'x',
        deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
      };
      const { post: old, placement } = await scheduled(
        busy === 'old' ? claim : {},
      );
      const post = await unsold(busy === 'new' ? claim : {});
      const schedule = jest.fn();
      for (const dto of [
        {},
        nextTime,
        nextFormat,
        { ...nextFormat, ...nextTime },
      ])
        await expect(
          edit(
            placement.id,
            { managedPostId: post.id, ...dto },
            undefined,
            schedule,
          ),
        ).rejects.toHaveProperty('status', 409);
      expect(schedule).not.toHaveBeenCalled();
      await expect(stored(old.id)).resolves.toEqual(old);
      await expect(stored(post.id)).resolves.toEqual(post);
      await expect(linked(placement.id)).resolves.toEqual(placement);
    },
  );

  it.each([
    ['with its time', jest.fn().mockResolvedValue(undefined), true],
    [
      'when Telegram refuses its time',
      jest.fn().mockRejectedValue(new Error('refused')),
      true,
    ],
    ['with a new format', undefined, false],
  ])(
    'ends the plan of a placement that gets a post %s (#9938)',
    async (_name, schedule, moves) => {
      const post = await unsold({ deleteAfterHours: 24 });
      const { placement } = await scheduled(
        {},
        { managedPostId: null, postPlan: 'LATER' },
      );
      await edit(
        placement.id,
        {
          managedPostId: post.id,
          postPlan: 'NONE',
          ...(moves
            ? { scheduledAt: new Date(Date.now() + 7_200_000).toISOString() }
            : { topDurationMinutes: 60 }),
        },
        undefined,
        schedule,
      ).catch(() => undefined);
      await expect(
        prisma.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
      ).resolves.toMatchObject({ managedPostId: post.id, postPlan: null });
    },
  );

  it('says that the new post is linked and the time is not when Telegram refuses the time', async () => {
    const { placement } = await scheduled();
    const post = await unsold();
    await expect(
      edit(
        placement.id,
        { managedPostId: post.id, ...nextTime },
        undefined,
        jest.fn().mockRejectedValue(new Error('Too many')),
      ),
    ).rejects.toThrow('The new post is linked, but the publication time stays');
    await expect(linked(placement.id)).resolves.toMatchObject({
      managedPostId: post.id,
      scheduledAt: placement.scheduledAt,
    });
  });

  it('removes the post without touching it when a format and no post are sent', async () => {
    const { post, placement } = await scheduled();
    await edit(placement.id, { managedPostId: null, ...nextFormat });
    await expect(stored(post.id)).resolves.toEqual(post);
    await expect(linked(placement.id)).resolves.toMatchObject({
      managedPostId: null,
      deleteAfterHoursSnapshot: 48,
    });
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
        // A link made before the check of the owner existed.
        const linked = await prisma.telegramAdSalePlacement.update({
          where: { id: placement.id },
          data: { managedPostId: post.id },
        });
        await expect(move(linked)).rejects.toThrow(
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
