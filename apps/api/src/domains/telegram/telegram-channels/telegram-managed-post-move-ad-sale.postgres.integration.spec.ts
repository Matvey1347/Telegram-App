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
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';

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
        publishManagedPost: () => Promise.resolve({ status: 'SCHEDULED' }),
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
      move: () => service.moveManagedPost(userId, source.id, soldPost.id, dto),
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

  it('drops a link made while the schedule was being cancelled', async () => {
    const { cancelScheduledManagedPost, move, placement, soldPost, stored } =
      await world(
        { status: 'SCHEDULED', managedPostId: null },
        { status: 'SCHEDULED', scheduledAt: new Date('2026-12-03T10:00:00Z') },
      );
    cancelScheduledManagedPost.mockImplementation(async () => {
      await db.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: { managedPostId: soldPost.id },
      });
    });
    await move();
    expect((await stored()).managedPostId).toBeNull();
  });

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

  it('does not deadlock with the deletion of its sale', async () => {
    const { move, sale, soldPost } = await world({ status: 'COMPLETED' });
    let moved: Promise<unknown> = Promise.resolve();
    await db.$transaction(
      async (tx) => {
        await tx.telegramAdSale.delete({ where: { id: sale.id } });
        moved = move().catch((error: unknown) => error);
        for (let blocked = 0n, tries = 0; !blocked && tries < 100; tries += 1) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          [{ blocked }] = await tx.$queryRaw<[{ blocked: bigint }]>`
            SELECT count(*) AS blocked FROM pg_stat_activity
            WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        }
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

    it('does not mark the moved post deleted with the old message', async () => {
      const { move, placement, sales, soldPost, workspaceId } = await world(
        finished,
        { ...republished, publishedAt: new Date() },
      );
      await deletePublishedPlacement(
        {
          ...sales,
          deletePlacementMessagesWithMtproto: move as never,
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
      expect(
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: soldPost.id },
        }),
      ).toMatchObject({ status: 'DRAFT', telegramRemoteStatus: 'NONE' });
    });
  });
});
