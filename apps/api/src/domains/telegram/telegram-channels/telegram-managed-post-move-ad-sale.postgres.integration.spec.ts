import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { deletePublishedPlacement } from '../telegram-ad-sales/telegram-ad-sales-placement-deletion';
import { reconcileSale } from '../telegram-ad-sales/telegram-ad-sales-publication-lifecycle';
import {
  getSaleDetails,
  includeSaleRelations,
} from '../telegram-ad-sales/telegram-ad-sales-sale-projections';
import { deleteSale } from '../telegram-ad-sales/telegram-ad-sales-sale-records';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

/** A sold ad stays in the channel it was sold for. */
integration('Move of a post that belongs to an ad sale (PostgreSQL)', () => {
  let db: PrismaClient;
  let userId: string;
  const workspaceIds: string[] = [];

  beforeAll(async () => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Requires an explicitly configured localhost database');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    userId = (
      await db.user.create({
        data: {
          email: `move-ad-sale-${randomUUID()}@example.invalid`,
          passwordHash: 'fixture',
          name: 'Synthetic QA',
        },
      })
    ).id;
  });
  afterEach(async () => {
    await db.workspace.deleteMany({
      where: { id: { in: workspaceIds.splice(0) } },
    });
  });
  afterAll(async () => {
    await db?.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  async function world(
    sold: Partial<Prisma.TelegramAdSalePlacementUncheckedCreateInput>,
    post: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
  ) {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Synthetic workspace', primaryCurrency: 'UAH' },
    });
    workspaceIds.push(workspaceId);
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId },
    });
    const channel = (title: string) =>
      db.telegramChannel.create({ data: { workspaceId, title } });
    const [source, target] = [await channel('Source'), await channel('Target')];
    const scope = { workspaceId, telegramChannelId: source.id };
    const group = await db.postGroup.create({
      data: {
        ...scope,
        title: 'Synthetic group',
        createdByMemberId: member.id,
      },
    });
    const managed = (
      title: string,
      data: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
    ) =>
      db.telegramManagedPost.create({
        data: {
          ...scope,
          title,
          text: title,
          assignedMemberId: member.id,
          groupId: group.id,
          status: 'DRAFT',
          ...data,
        },
      });
    const plain = await managed('Plain post', { groupPosition: 1 });
    const soldPost = await managed('Sold post', { groupPosition: 2, ...post });
    const message = await db.telegramPost.create({
      data: { ...scope, telegramMessageId: '777001', postDate: new Date() },
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Synthetic advertiser',
        settlementCurrency: 'UAH',
        status: 'CONFIRMED',
      },
    });
    const placement = await db.telegramAdSalePlacement.create({
      data: {
        ...scope,
        telegramAdSaleId: sale.id,
        managedPostId: soldPost.id,
        telegramPostId: message.id,
        scheduledAt: new Date('2026-12-03T10:00:00.000Z'),
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 10,
        minimumPrice: 0,
        agreedPrice: 10,
        currency: 'UAH',
        ...sold,
      },
    });
    const cancelScheduledManagedPost = jest.fn();
    const publishManagedPost = jest.fn(() =>
      Promise.resolve({ status: 'SCHEDULED' }),
    );
    const service = new TelegramManagedPostMoveService(
      db as never,
      {} as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      {} as never,
      new TelegramManagedPostRevisionStore(db as never),
      {
        normalizePostGroupNumbering: jest.fn(),
        postGroupForWorkspace: jest.fn(),
      } as never,
      {
        cancelScheduledManagedPost,
        publishManagedPost,
      } as never,
      {} as never,
    );
    const dto = { targetTelegramChannelId: target.id };
    /** What the sale actions get from the ad sales service. */
    const sales = {
      prisma: db as never,
      workspace: () => Promise.resolve(workspaceId),
      getSaleDetails: (scope: string, id: string) =>
        getSaleDetails(
          {
            prisma: db as never,
            includeSaleRelations: () => includeSaleRelations(undefined),
          },
          scope,
          id,
        ),
      getSale: () => Promise.resolve({}) as never,
      invalidateAvailabilityCache: () => undefined,
      notifyAdDeletionDueWorkChanged: () => undefined,
      recalculateAdvertiserStats: () => Promise.resolve() as never,
      reconcilePlacementMetrics: () => Promise.resolve({}) as never,
    };
    return {
      source,
      target,
      sale,
      sales,
      workspaceId,
      soldPost,
      message,
      placement,
      cancelScheduledManagedPost,
      publishManagedPost,
      plain,
      move: () => service.moveManagedPost(userId, source.id, soldPost.id, dto),
      moveTo: (postId: string, from: string, to: string) =>
        service.moveManagedPost(userId, from, postId, {
          targetTelegramChannelId: to,
        }),
      moveGroup: (onProgress?: () => Promise<void>) =>
        service.movePostGroup(userId, group.id, dto, onProgress),
      posts: () =>
        db.telegramManagedPost.findMany({
          where: { id: { in: [plain.id, soldPost.id] } },
          orderBy: { groupPosition: 'asc' },
        }),
      stored: () =>
        db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
    };
  }

  it.each([
    ['RESERVED', 'DRAFT'],
    ['SCHEDULED', 'SCHEDULED'],
    ['PUBLISHED', 'PUBLISHED'],
  ] as const)(
    'refuses to move the post of a %s ad and touches nothing',
    async (status, postStatus) => {
      const { cancelScheduledManagedPost, move, placement, posts, stored } =
        await world(
          { status },
          { status: postStatus, scheduledAt: new Date('2026-12-03T10:00:00Z') },
        );
      const before = await posts();
      await expect(move()).rejects.toThrow(ConflictException);
      expect(cancelScheduledManagedPost).not.toHaveBeenCalled();
      expect(await posts()).toEqual(before);
      expect(await stored()).toEqual(placement);
    },
  );

  it('refuses a group with such a post before the first post moves', async () => {
    const { moveGroup, posts } = await world({ status: 'RESERVED' });
    const before = await posts();
    await expect(moveGroup()).rejects.toThrow(/Sold post.*ad sale/);
    expect(await posts()).toEqual(before);
  });

  it.each([
    ['COMPLETED', { status: 'COMPLETED' }],
    ['CANCELLED', { status: 'CANCELLED' }],
    ['MISSED', { status: 'MISSED' }],
    ['deleted', { status: 'PUBLISHED', deletedAt: new Date() }],
  ] as const)(
    'moves the post of a finished ad (%s), which keeps its message only',
    async (_name, sold) => {
      const { message, move, posts, stored, target } = await world(sold);
      await move();
      expect((await posts()).map((post) => post.telegramChannelId)).toContain(
        target.id,
      );
      expect(await stored()).toMatchObject({
        status: sold.status,
        managedPostId: null,
        telegramPostId: message.id,
      });
    },
  );

  it('moves a post that an old link still ties to another channel', async () => {
    const { move, soldPost, placement, stored, target } = await world({
      status: 'SCHEDULED',
    });
    // As it was before the refusal: the ad was sold for the target channel.
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { telegramChannelId: target.id },
    });
    await move();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: soldPost.id },
      }),
    ).toMatchObject({ telegramChannelId: target.id });
    // Kept, the link would come alive with the numbers of the moved post.
    expect((await stored()).managedPostId).toBeNull();
  });

  it.each(['native-cancel-acked:synthetic', undefined])(
    'keeps the schedule of a post sold while it was being cancelled (claim %s)',
    async (claim) => {
      const at = new Date('2026-12-28T10:00:00Z');
      const { cancelScheduledManagedPost, move, placement, ...rest } =
        await world(
          { status: 'SCHEDULED', managedPostId: null },
          { status: 'SCHEDULED', scheduledAt: at },
        );
      const { publishManagedPost, soldPost, source, stored } = rest;
      cancelScheduledManagedPost.mockImplementation(async () => {
        await db.telegramManagedPost.update({
          where: { id: soldPost.id },
          data: { deliveryClaimOwner: claim ?? null },
        });
        await db.telegramAdSalePlacement.update({
          where: { id: placement.id },
          data: { managedPostId: soldPost.id },
        });
        return claim;
      });
      await expect(move()).rejects.toThrow(ConflictException);
      expect((await stored()).managedPostId).toBe(soldPost.id);
      expect(
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: soldPost.id },
        }),
      ).toMatchObject({
        telegramChannelId: source.id,
        groupId: soldPost.groupId,
        status: 'SCHEDULED',
        scheduledAt: at,
        // Telegram lost the message only when there was a native schedule.
        scheduleMode: claim ? 'LOCAL' : null,
        deliveryClaimOwner: null,
      });
      // Nothing that can fail stands between the refusal and the schedule.
      expect(publishManagedPost).not.toHaveBeenCalled();
    },
  );

  it('moves a group back when a post in it is sold meanwhile', async () => {
    const { moveGroup, placement, posts, soldPost, source } = await world({
      status: 'RESERVED',
      managedPostId: null,
    });
    await expect(
      moveGroup(async () => {
        await db.telegramAdSalePlacement.update({
          where: { id: placement.id },
          data: { managedPostId: soldPost.id },
        });
      }),
    ).rejects.toThrow(ConflictException);
    expect((await posts()).map((post) => post.telegramChannelId)).toEqual([
      source.id,
      source.id,
    ]);
  });

  it.each(['post', 'group'])(
    'still publishes at its time a post sold during a move of its %s when Telegram takes no new schedule',
    async (moved) => {
      const at = new Date(Date.now() + 60 * 60_000);
      const { cancelScheduledManagedPost, placement, ...rest } = await world(
        { status: 'SCHEDULED', managedPostId: null },
        {
          status: 'SCHEDULED',
          scheduledAt: at,
          scheduleMode: 'TELEGRAM_NATIVE',
          sourceType: 'MTPROTO',
          sourceId: 'synthetic-account',
          telegramScheduledMessageIds: ['81'],
          telegramRemoteStatus: 'SCHEDULED',
        },
      );
      const { move, moveGroup, posts, publishManagedPost, soldPost } = rest;
      const { source, workspaceId } = rest;
      const claim = 'native-cancel-acked:synthetic';
      cancelScheduledManagedPost.mockImplementation(async () => {
        await db.telegramManagedPost.update({
          where: { id: soldPost.id },
          data: { deliveryClaimOwner: claim },
        });
        await db.telegramAdSalePlacement.update({
          where: { id: placement.id },
          data: { managedPostId: soldPost.id },
        });
        return claim;
      });
      publishManagedPost.mockRejectedValue(
        new Error('No connected source has posting permission'),
      );
      // The post is known to have stayed: a refusal, not an unverified state.
      await expect(moved === 'post' ? move() : moveGroup()).rejects.toThrow(
        ConflictException,
      );
      expect((await posts()).map((post) => post.telegramChannelId)).toEqual([
        source.id,
        source.id,
      ]);

      const published = jest.fn((...sent: string[]) =>
        db.telegramManagedPost.update({
          where: { id: sent[2] },
          data: { status: 'PUBLISHED' },
        }),
      );
      const stub = {} as never;
      const lane = new TelegramManagedPostReconciliationService(
        db as never,
        stub,
        stub,
        stub,
        { isProductionDeliveryRuntime: () => true } as never,
        stub,
        stub,
        stub,
        stub,
        new TelegramManagedPostDeliveryDispatcherService(
          db as never,
          { publishManagedPost: published } as never,
          new TelegramManagedPostSendJournalService(db as never),
          stub,
        ),
      );
      const sent = () =>
        published.mock.calls.filter(([, , id]) => id === soldPost.id);
      await lane.publishDueLocallyScheduledManagedPosts();
      expect(sent()).toEqual([]);
      jest.useFakeTimers({
        now: new Date(+at + 1_000),
        doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
      });
      try {
        await lane.publishDueLocallyScheduledManagedPosts();
        const released = async () => {
          const post = (await posts())[1];
          return post.status === 'PUBLISHED' && !post.deliveryClaimOwner;
        };
        for (let i = 0; i < 100 && !(await released()); i += 1)
          await new Promise((resolve) => setTimeout(resolve, 10));
      } finally {
        jest.useRealTimers();
      }
      expect(sent()).toEqual([[workspaceId, source.id, soldPost.id]]);
    },
  );

  it('leaves a post where somebody else has moved it when the group goes back', async () => {
    const { moveGroup, moveTo, placement, plain, soldPost, target } =
      await world({ status: 'RESERVED', managedPostId: null });
    const third = await db.telegramChannel.create({
      data: { workspaceId: plain.workspaceId, title: 'Third' },
    });
    let left = false;
    await expect(
      moveGroup(async () => {
        // The refusal of the second post is reported too.
        if (left) return;
        left = true;
        await moveTo(plain.id, target.id, third.id);
        await db.telegramAdSalePlacement.update({
          where: { id: placement.id },
          data: { managedPostId: soldPost.id },
        });
      }),
    ).rejects.toThrow(/Rollback also failed/);
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: plain.id },
      }),
    ).toMatchObject({ telegramChannelId: third.id });
  });

  /** Waits until another session is blocked by this transaction. */
  async function untilBlocked(tx: Prisma.TransactionClient) {
    for (let tries = 0; tries < 100; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const [{ blocked }] = await tx.$queryRaw<[{ blocked: bigint }]>`
        SELECT count(*) AS blocked FROM pg_stat_activity
        WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
      if (blocked) return;
    }
    throw new Error('Nothing waits for this transaction');
  }

  it('does not deadlock with the deletion of its sale', async () => {
    const { move, sale, soldPost } = await world({ status: 'COMPLETED' });
    let moved: Promise<unknown> = Promise.resolve();
    await db.$transaction(
      async (tx) => {
        await tx.telegramAdSale.delete({ where: { id: sale.id } });
        moved = move().catch((error: unknown) => error);
        await untilBlocked(tx);
        await tx.telegramManagedPost.delete({ where: { id: soldPost.id } });
      },
      { timeout: 15_000 },
    );
    expect(String(await moved)).toMatch(/error/i);
    expect(String(await moved)).not.toMatch(/deadlock/i);
  });

  describe('a finished ad whose post moves while the sale is being changed', () => {
    const finished = { status: 'COMPLETED', publishedAt: new Date() } as const;
    const republished = {
      status: 'PUBLISHED',
      telegramIdVerificationStatus: 'VERIFIED',
      telegramMessageIds: ['900001'],
    } satisfies Partial<Prisma.TelegramManagedPostUncheckedCreateInput>;

    it('keeps the moved post when the sale is deleted', async () => {
      const { move, sale, sales, soldPost, target } = await world(finished);
      await deleteSale(
        {
          ...sales,
          deletePublishedPlacement: move as never,
          telegramManagedPostPublicationService: {} as never,
        },
        userId,
        sale.id,
      );
      expect(
        await db.telegramManagedPost.findUnique({ where: { id: soldPost.id } }),
      ).toMatchObject({ telegramChannelId: target.id });
      expect(await db.telegramAdSale.count({ where: { id: sale.id } })).toBe(0);
    });

    it('still deletes the post that stayed', async () => {
      const { sale, sales, soldPost } = await world(finished);
      await deleteSale(
        {
          ...sales,
          deletePublishedPlacement: (() => Promise.resolve({})) as never,
          telegramManagedPostPublicationService: {} as never,
        },
        userId,
        sale.id,
      );
      expect(
        await db.telegramManagedPost.findUnique({ where: { id: soldPost.id } }),
      ).toBeNull();
    });

    it.each(['metrics are read', 'its message is looked up'])(
      'synchronizes nothing from the moved post (moved while %s)',
      async (when) => {
        const { move, sale, sales, soldPost, stored } = await world(
          { ...finished, telegramPostId: null },
          republished,
        );
        const moves = async () => {
          await move();
          await db.telegramManagedPost.update({
            where: { id: soldPost.id },
            data: republished,
          });
        };
        const early = when === 'metrics are read';
        await reconcileSale(
          {
            ...sales,
            prisma: {
              telegramManagedPost: db.telegramManagedPost,
              telegramAdSalePlacement: db.telegramAdSalePlacement,
              telegramPost: {
                findFirst: () => (early ? null : moves().then(() => null)),
              },
            } as never,
            reconcilePlacementMetrics: () =>
              (early ? moves() : Promise.resolve()).then(() => ({})) as never,
            telegramManagedPostRemoteSyncService: {
              syncManagedPosts: () => Promise.resolve(),
            } as never,
          },
          userId,
          sale.id,
        );
        expect(await stored()).toMatchObject({
          status: 'COMPLETED',
          managedPostId: null,
          plannedDeleteAt: null,
        });
      },
    );

    const removeAd = (
      { placement, sales, workspaceId }: Awaited<ReturnType<typeof world>>,
      deleteMessages: () => Promise<unknown>,
    ) =>
      deletePublishedPlacement(
        {
          ...sales,
          deletePlacementMessagesWithMtproto: deleteMessages as never,
          sourceAccessService: {
            sourcesForChannel: () =>
              Promise.resolve([
                {
                  sourceType: 'MTPROTO',
                  sourceId: 'source',
                  permissions: { canDeleteMessages: true },
                },
              ]),
          } as never,
          telegramBotApiClient: {} as never,
          telegramChannelAccessService: {} as never,
        },
        workspaceId,
        placement.id,
      );

    it.each([
      ['an ad', false],
      ['a sale with a cancelled schedule', true],
    ])(
      'deletes %s without a deadlock with a move',
      async (_name, scheduled) => {
        const sold = await world(
          scheduled ? { status: 'SCHEDULED' } : finished,
          scheduled
            ? { status: 'SCHEDULED', telegramScheduledMessageIds: ['81'] }
            : republished,
        );
        const { placement, sale, sales, soldPost } = sold;
        const claim = 'native-cancel-acked:synthetic';
        const remove = () =>
          scheduled
            ? deleteSale(
                {
                  ...sales,
                  deletePublishedPlacement: jest.fn(),
                  telegramManagedPostPublicationService: {
                    cancelScheduledManagedPost: async () => {
                      await db.telegramManagedPost.update({
                        where: { id: soldPost.id },
                        data: { deliveryClaimOwner: claim },
                      });
                      return claim;
                    },
                  } as never,
                },
                userId,
                sale.id,
              )
            : removeAd(sold, () => Promise.resolve());
        let removed: Promise<unknown> = Promise.resolve();
        // Takes its locks in the order of a move: the placement, then the post.
        await db.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT 1 FROM "TelegramAdSalePlacement"
            WHERE "id" = ${placement.id} FOR UPDATE`;
            removed = remove().then(
              () => 'removed',
              (error: unknown) => String(error),
            );
            await untilBlocked(tx);
            await tx.$queryRaw`SELECT 1 FROM "TelegramManagedPost"
            WHERE "id" = ${soldPost.id} FOR UPDATE`;
          },
          { timeout: 15_000 },
        );
        expect(await removed).toBe('removed');
      },
    );

    it.each([
      ['moved', false],
      ['moved there and back', true],
    ])(
      'does not mark a post %s deleted with the old message',
      async (_name, back) => {
        const sold = await world(finished, {
          ...republished,
          publishedAt: new Date(),
        });
        const { move, moveTo, soldPost, source, target } = sold;
        await removeAd(sold, async () => {
          await move();
          if (back) await moveTo(soldPost.id, target.id, source.id);
        });
        expect(
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: soldPost.id },
          }),
        ).toMatchObject({ status: 'DRAFT', telegramRemoteStatus: 'NONE' });
      },
    );
  });
});
