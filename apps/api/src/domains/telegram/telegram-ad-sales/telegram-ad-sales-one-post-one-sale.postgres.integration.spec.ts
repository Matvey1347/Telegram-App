import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { TelegramAdSalesBotCommandExecutorService } from './telegram-ad-sales-bot-command-executor.service';
import { TelegramAdSalesBulkService } from './telegram-ad-sales-bulk.service';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { retryDeletion } from './telegram-ad-sales-placement-deletion';
import {
  attachManagedPost,
  updatePlacement,
} from './telegram-ad-sales-placement-editing';
import {
  appendPlacementFinancials,
  getSaleDetails,
  includeSaleRelations,
  mapPlacement,
} from './telegram-ad-sales-sale-projections';
import { cancelSalePublications } from './telegram-ad-sales-publication-lifecycle';
import { deleteSale } from './telegram-ad-sales-sale-records';
import { serializableWithRetry } from './telegram-ad-sales-sold-post';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const postDate = new Date('2026-12-01T09:00:00.000Z');
type PlacementData = Partial<Prisma.TelegramAdSalePlacementUncheckedCreateInput>;
type SaleData = Partial<Prisma.TelegramAdSaleUncheckedCreateInput>;

/** Two running ads with one post: the shorter one would remove it for both. */
integration('One post is sold once at a time (PostgreSQL)', () => {
  let db: PrismaClient;
  let prisma: PrismaService;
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
    prisma = db as PrismaService;
    userId = (
      await db.user.create({
        data: {
          email: `one-sale-${randomUUID()}@example.invalid`,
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

  async function world() {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Synthetic workspace', primaryCurrency: 'UAH' },
    });
    workspaceIds.push(workspaceId);
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Synthetic channel' },
    });
    const scope = { workspaceId, telegramChannelId: channel.id };
    let number = 777000;
    /** A published post: our record and the message Telegram gave back. */
    const published = async () => {
      const telegramMessageId = String((number += 1));
      const message = await db.telegramPost.create({
        data: { ...scope, telegramMessageId, postDate },
      });
      const post = await db.telegramManagedPost.create({
        data: {
          ...scope,
          title: 'Synthetic post',
          text: 'Synthetic post',
          assignedMemberId: member.id,
          status: 'PUBLISHED',
          publishedAt: postDate,
          telegramIdVerificationStatus: 'VERIFIED',
          telegramMessageIds: [telegramMessageId],
          telegramRemoteStatus: 'PUBLISHED',
        },
      });
      return { message, post };
    };
    const sold = async (placement: PlacementData = {}, deal: SaleData = {}) => {
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          title: 'First deal',
          advertiserName: 'Synthetic advertiser',
          settlementCurrency: 'UAH',
          status: 'CONFIRMED',
          ...deal,
        },
      });
      return db.telegramAdSalePlacement.create({
        data: {
          ...scope,
          telegramAdSaleId: sale.id,
          status: 'RESERVED',
          scheduledAt: new Date('2026-12-03T10:00:00.000Z'),
          timezone: 'UTC',
          pricingMode: 'MANUAL',
          expectedViews: 100,
          recommendedPrice: 10,
          minimumPrice: 0,
          agreedPrice: 10,
          currency: 'UAH',
          deleteAfterHoursSnapshot: 24,
          ...placement,
        },
      });
    };
    type Placement = Awaited<ReturnType<typeof sold>>;
    const base = {
      prisma,
      workspace: () => Promise.resolve(workspaceId),
      appendPlacementFinancials: (value: unknown) =>
        appendPlacementFinancials(undefined, value) as never,
      mapPlacement: (value: unknown) => mapPlacement(undefined, value) as never,
      getSaleDetails: (scopeId: string, id: string) =>
        getSaleDetails(
          {
            prisma,
            includeSaleRelations: () => includeSaleRelations(undefined),
          },
          scopeId,
          id,
        ),
      ensurePlacementBelongsToSale: (
        scopeId: string,
        saleId: string,
        id: string,
      ) =>
        TelegramAdSalesService.prototype['ensurePlacementBelongsToSale'].call(
          { prisma },
          scopeId,
          saleId,
          id,
        ) as never,
      notifyAdDeletionDueWorkChanged: () => undefined,
      invalidateAvailabilityCache: () => undefined,
    };
    const addPostsToGroup = jest.fn().mockResolvedValue(undefined);
    const attach = (
      { telegramAdSaleId, id }: Placement,
      dto: Parameters<typeof attachManagedPost>[4],
    ) =>
      attachManagedPost(
        {
          ...base,
          telegramPostGroupsService: {
            ensureAdvertiseSystemGroup: () => Promise.resolve({ id: 'group' }),
            addPostsToGroup,
          } as never,
        },
        userId,
        telegramAdSaleId,
        id,
        dto,
      );
    const patch = (
      { telegramAdSaleId, id }: Placement,
      dto: Parameters<typeof updatePlacement>[4],
    ) =>
      updatePlacement(
        {
          ...base,
          assertPlacementTransition: () => undefined,
          notificationProjector: undefined,
          telegramManagedPostPublicationService: {} as never,
        },
        userId,
        telegramAdSaleId,
        id,
        dto,
      );
    const members = {
      resolveAssignedMemberId: () =>
        Promise.resolve({
          workspaceId,
          assignedMemberId: member.id,
          currentMembership: { workspace: { timezone: 'UTC' } },
        }),
    } as never;
    const silent = { info: () => undefined, clearByPrefix: () => undefined };
    const sales = {
      getSale: (_: string, id: string) => Promise.resolve({ id }),
      recalculateAdvertiserStats: () => Promise.resolve(undefined),
    } as never;
    const checkout = (posts: string[]) =>
      new TelegramAdSalesCheckoutService(
        prisma,
        members,
        { getRate: () => Promise.resolve(1) } as never,
        { ensureSystemCategories: () => Promise.resolve(undefined) } as never,
        silent as never,
        silent as never,
        sales,
      ).create(userId, {
        advertiserName: 'Synthetic advertiser',
        origin: 'DIRECT',
        settlementCurrency: 'UAH',
        financeSkipped: true,
        idempotencyKey: randomUUID(),
        placements: posts.map((telegramPostId) => ({
          telegramChannelId: channel.id,
          telegramPostId,
          scheduledAt: postDate.toISOString(),
          timezone: 'UTC',
          pricingMode: 'MANUAL',
          agreedPrice: 10,
          expectedViews: 100,
          recommendedPrice: 0,
          minimumPrice: 0,
          currency: 'UAH',
        })),
      } as never);
    const bulk = (posts: string[]) =>
      new TelegramAdSalesBulkService(
        prisma,
        members,
        silent as never,
        silent as never,
        sales,
      ).create(userId, {
        target: { type: 'CHANNEL', channelId: channel.id },
        defaults: {
          advertiserName: 'Synthetic advertiser',
          time: '09:00',
          timezone: 'UTC',
          agreedPrice: 10,
          settlementCurrency: 'UAH',
        },
        rows: posts.map((telegramPostId, index) => ({
          clientRowId: `row-${index}`,
          date: '2026-12-01',
          channelOverrides: [{ channelId: channel.id, telegramPostId }],
        })),
      } as never);
    const placements = (where: Prisma.TelegramAdSalePlacementWhereInput = {}) =>
      db.telegramAdSalePlacement.count({ where: { workspaceId, ...where } });
    const stored = ({ id }: { id: string }) =>
      db.telegramAdSalePlacement.findUniqueOrThrow({ where: { id } });
    return {
      workspaceId,
      channel,
      member,
      members,
      published,
      sold,
      base,
      attach,
      addPostsToGroup,
      patch,
      checkout,
      bulk,
      placements,
      stored,
    };
  }
  type World = Awaited<ReturnType<typeof world>>;
  type Published = Awaited<ReturnType<World['published']>>;

  const links = {
    'our post': ({ post }: Published) => ({ managedPostId: post.id }),
    'the message': ({ message }: Published) => ({ telegramPostId: message.id }),
  };
  const bothLinks = Object.entries(links);
  const pairs = bothLinks.flatMap(([first, one]) =>
    bothLinks.map(([second, two]) => ({ first, second, one, two })),
  );

  describe.each(pairs)(
    'a running sale holds $first, another wants $second',
    ({ one, two }) => {
      it('refuses to attach it and to set it in an edit', async () => {
        const w = await world();
        const item = await w.published();
        await w.sold({ status: 'PUBLISHED', ...one(item) });
        const next = await w.sold();

        for (const link of [w.attach, w.patch]) {
          const refused = link(next, two(item));
          await expect(refused).rejects.toThrow(ConflictException);
          await expect(refused).rejects.toThrow('First deal');
        }
        expect(w.addPostsToGroup).not.toHaveBeenCalled();
        expect(await w.stored(next)).toMatchObject({
          status: 'RESERVED',
          managedPostId: null,
          telegramPostId: null,
        });
      });

      it.each([
        ['completed', { status: 'COMPLETED' }, {}],
        ['cancelled', { status: 'CANCELLED' }, { status: 'CANCELLED' }],
        ['missed', { status: 'MISSED' }, {}],
        ['removed', { status: 'PUBLISHED', deletedAt: postDate }, {}],
        [
          'permanent in a completed deal',
          { status: 'PUBLISHED', isPermanentSnapshot: true },
          { status: 'COMPLETED' },
        ],
      ] as Array<[string, PlacementData, SaleData]>)(
        'a %s ad does not hold it',
        async (_, placement, deal) => {
          const w = await world();
          const item = await w.published();
          const old = await w.sold({ ...placement, ...one(item) }, deal);
          await w.attach(await w.sold(), two(item));
          await w.patch(old, { manualPriceReason: 'Still editable' });

          // Our post serves the new sale only, or the old one could remove it.
          const { managedPostId, telegramPostId } = await w.stored(old);
          expect(managedPostId).toBeNull();
          expect(telegramPostId).toBe(old.telegramPostId);
        },
      );
    },
  );

  it('a timed ad still on air holds its post even in a completed deal', async () => {
    const w = await world();
    const item = await w.published();
    await w.sold(
      { status: 'PUBLISHED', telegramPostId: item.message.id },
      { status: 'COMPLETED' },
    );
    await expect(
      w.attach(await w.sold(), { managedPostId: item.post.id }),
    ).rejects.toThrow(ConflictException);
  });

  it('refuses the same post in a second placement of one deal', async () => {
    const w = await world();
    const item = await w.published();
    const first = await w.sold({ managedPostId: item.post.id });
    const second = await db.telegramAdSalePlacement.create({
      data: { ...first, id: undefined, managedPostId: null, creativeSnapshot: undefined },
    });
    await expect(
      w.attach(second, { managedPostId: item.post.id }),
    ).rejects.toThrow(ConflictException);
  });

  it('keeps its own post through a repeated attach and an edit', async () => {
    const w = await world();
    const { post, message } = await w.published();
    const placement = await w.sold();
    await w.attach(placement, { managedPostId: post.id });
    await w.attach(placement, { telegramPostId: message.id });
    await w.patch(placement, { managedPostId: post.id, expectedViews: 7 });
    expect(await w.stored(placement)).toMatchObject({
      status: 'PUBLISHED',
      managedPostId: post.id,
      telegramPostId: message.id,
      expectedViews: 7,
    });
  });

  it('refuses it together with a new price or a missed mark', async () => {
    const w = await world();
    const item = await w.published();
    await w.sold({ managedPostId: item.post.id });
    const next = await w.sold();
    for (const change of [{ agreedPrice: 25 }, { status: 'MISSED' as const }])
      await expect(
        w.patch(next, { ...change, telegramPostId: item.message.id }),
      ).rejects.toThrow(ConflictException);
    const { agreedPrice, status } = await w.stored(next);
    expect([Number(agreedPrice), status]).toEqual([10, 'RESERVED']);
  });

  it.each(['checkout', 'bulk'] as const)(
    'a %s does not sell a sold post and sells a free one',
    async (path) => {
      const w = await world();
      const [item, free, twice] = [
        await w.published(),
        await w.published(),
        await w.published(),
      ];
      await w.sold({ managedPostId: item.post.id });

      await expect(w[path]([free.message.id, item.message.id])).rejects.toThrow(
        ConflictException,
      );
      await expect(
        w[path]([twice.message.id, twice.message.id]),
      ).rejects.toThrow(ConflictException);
      expect(await w.placements()).toBe(1);

      await w[path]([free.message.id]);
      expect(await w.placements({ telegramPostId: free.message.id })).toBe(1);
    },
  );

  it('sells one post once when many ask at the same moment', async () => {
    const w = await world();
    for (let round = 0; round < 5; round += 1) {
      const item = await w.published();
      const [a, b, c, d] = [
        await w.sold(),
        await w.sold(),
        await w.sold(),
        await w.sold(),
      ];
      const outcomes = await Promise.allSettled([
        w.attach(a, { managedPostId: item.post.id }),
        w.attach(b, { telegramPostId: item.message.id }),
        w.patch(c, { managedPostId: item.post.id }),
        w.patch(d, { telegramPostId: item.message.id, agreedPrice: 25 }),
        w.checkout([item.message.id]),
        w.bulk([item.message.id]),
      ]);
      const refused = outcomes.flatMap((outcome) =>
        outcome.status === 'rejected' ? [outcome.reason as unknown] : [],
      );
      expect(refused).toHaveLength(5);
      for (const reason of refused)
        expect(reason).toBeInstanceOf(ConflictException);
      expect(
        await w.placements({
          OR: [
            { managedPostId: item.post.id },
            { telegramPostId: item.message.id },
          ],
        }),
      ).toBe(1);
    }
  });

  it('attaches different posts at the same moment', async () => {
    const w = await world();
    const jobs: Array<[Awaited<ReturnType<World['sold']>>, string]> = [];
    for (let index = 0; index < 5; index += 1)
      jobs.push([await w.sold(), (await w.published()).post.id]);
    await Promise.all(
      jobs.map(([placement, managedPostId]) =>
        w.attach(placement, { managedPostId }),
      ),
    );
    expect(await w.placements({ managedPostId: { not: null } })).toBe(5);
  });

  it('repeats a transaction that lost to a concurrent one in a raw query', async () => {
    const w = await world();
    const { id } = await w.sold();
    let attempts = 0;
    await serializableWithRetry(prisma, async (tx) => {
      attempts += 1;
      await tx.telegramAdSalePlacement.findUniqueOrThrow({ where: { id } });
      if (attempts === 1)
        await db.telegramAdSalePlacement.update({
          where: { id },
          data: { expectedViews: 200 },
        });
      await tx.$executeRaw`UPDATE "TelegramAdSalePlacement"
        SET "expectedViews" = "expectedViews" + 1 WHERE "id" = ${id}`;
    });
    expect(attempts).toBe(2);
    expect((await w.stored({ id })).expectedViews).toBe(201);
  });

  describe('an old deal whose post was sold again', () => {
    async function resold() {
      const w = await world();
      const item = await w.published();
      const old = await w.sold({
        status: 'COMPLETED',
        isPermanentSnapshot: true,
        publishedAt: postDate,
        managedPostId: item.post.id,
        telegramPostId: item.message.id,
      });
      const next = await w.sold();
      await w.attach(next, { managedPostId: item.post.id });
      const deletePublishedPlacement = jest.fn().mockResolvedValue({});
      return { w, item, old, next, deletePublishedPlacement };
    }

    it('is deleted without the post', async () => {
      const { w, item, old, next, deletePublishedPlacement } = await resold();
      await deleteSale(
        {
          ...w.base,
          deletePublishedPlacement,
          recalculateAdvertiserStats: () => Promise.resolve(undefined),
          telegramManagedPostPublicationService: {} as never,
        } as never,
        userId,
        old.telegramAdSaleId,
      );
      expect(deletePublishedPlacement).not.toHaveBeenCalled();
      expect(await w.placements({ id: old.id })).toBe(0);
      expect(await w.stored(next)).toMatchObject({
        managedPostId: item.post.id,
        telegramPostId: item.message.id,
      });
    });

    /** Two old ads; the second post is sold while the first one is removed. */
    async function soldMeanwhile(status: 'COMPLETED' | 'CANCELLED') {
      const w = await world();
      const [first, second] = [await w.published(), await w.published()];
      const old = await w.sold({
        status,
        publishedAt: postDate,
        managedPostId: first.post.id,
      });
      await db.telegramAdSalePlacement.create({
        data: {
          ...old,
          id: undefined,
          creativeSnapshot: undefined,
          createdAt: new Date(old.createdAt.getTime() + 1000),
          scheduledAt: new Date(old.scheduledAt.getTime() + 1000),
          managedPostId: second.post.id,
        },
      });
      const next = await w.sold();
      const remove = jest.fn(async () => {
        if (remove.mock.calls.length === 1)
          await w.attach(next, { managedPostId: second.post.id });
      });
      return { w, old, next, second, remove };
    }

    it('is deleted without a post sold while it is being deleted', async () => {
      const { w, old, next, second, remove } = await soldMeanwhile('COMPLETED');
      await deleteSale(
        {
          ...w.base,
          deletePublishedPlacement: remove,
          recalculateAdvertiserStats: () => Promise.resolve(undefined),
          telegramManagedPostPublicationService: {} as never,
        } as never,
        userId,
        old.telegramAdSaleId,
      );
      expect(remove).toHaveBeenCalledTimes(1);
      expect(await w.stored(next)).toMatchObject({
        managedPostId: second.post.id,
      });
    });

    it('does not cancel a publication sold while the others are cancelled', async () => {
      const { w, old, remove } = await soldMeanwhile('CANCELLED');
      const { deleted, failed } = await cancelSalePublications(
        {
          ...w.base,
          getSale: () => Promise.resolve({}),
          telegramManagedPostMoveService: { deleteManagedPost: remove },
        } as never,
        userId,
        old.telegramAdSaleId,
      );
      expect(remove).toHaveBeenCalledTimes(1);
      expect([deleted, failed]).toEqual([1, 1]);
    });

    it('cannot get a removal time by an edit', async () => {
      const { w, old } = await resold();
      const timed = await db.telegramAdProduct.create({
        data: {
          workspaceId: w.workspaceId,
          telegramChannelId: w.channel.id,
          name: '1/24',
          currency: 'UAH',
          defaultPricingMode: 'MANUAL',
          deleteAfterHours: 24,
        },
      });
      await expect(
        w.patch(old, { telegramAdProductId: timed.id }),
      ).rejects.toThrow(ConflictException);
      expect((await w.stored(old)).plannedDeleteAt).toBeNull();
    });

    it('cannot remove the message by a repeated deletion', async () => {
      const { w, old, deletePublishedPlacement } = await resold();
      await db.telegramAdSalePlacement.update({
        where: { id: old.id },
        data: { isPermanentSnapshot: false },
      });
      await expect(
        retryDeletion(
          {
            ...w.base,
            deletePublishedPlacement,
            getSale: () => Promise.resolve({}),
          } as never,
          userId,
          old.telegramAdSaleId,
          old.id,
          {},
        ),
      ).rejects.toThrow(ConflictException);
      expect(deletePublishedPlacement).not.toHaveBeenCalled();
    });
  });

  describe('the system bot', () => {
    async function bot() {
      const w = await world();
      const product = await db.telegramAdProduct.create({
        data: {
          workspaceId: w.workspaceId,
          telegramChannelId: w.channel.id,
          name: '1/24',
          currency: 'UAH',
          defaultPricingMode: 'MANUAL',
        },
      });
      const item = await w.published();
      const reserve = jest.fn().mockRejectedValue(new Error('reserved'));
      const claim = jest.fn().mockRejectedValue(new Error('claimed'));
      const commit = (extra: object) =>
        new TelegramAdSalesBotCommandExecutorService(
          prisma,
          w.members,
          {} as never,
          {
            resolve: () =>
              Promise.resolve({
                channelIds: [w.channel.id],
                networkId: null,
                audienceWeightsByChannel: {},
                formats: [
                  {
                    name: '1/24',
                    productIdsByChannel: { [w.channel.id]: product.id },
                  },
                ],
              }),
          } as never,
          { claim } as never,
          { assertAvailable: () => Promise.resolve(undefined) } as never,
          { reserve } as never,
        ).commit(userId, {
          commandId: 'command-1',
          deliveryAction: 'SAVE_DRAFT',
          existingManagedPostId: item.post.id,
          ...extra,
        } as never);
      return { w, item, reserve, claim, commit };
    }
    const newDeal = (w: World) => ({ channelId: w.channel.id, formatName: '1/24' });

    it('refuses a sold post before it creates or takes a deal', async () => {
      const { w, item, reserve, claim, commit } = await bot();
      await w.sold({ telegramPostId: item.message.id });
      const free = await w.sold();
      await expect(commit(newDeal(w))).rejects.toThrow(ConflictException);
      await expect(commit({ existingPlacementId: free.id })).rejects.toThrow(
        ConflictException,
      );
      expect(reserve).not.toHaveBeenCalled();
      expect(claim).not.toHaveBeenCalled();
    });

    it('goes on with the deal the same command has already made', async () => {
      const { w, item, commit } = await bot();
      const link = { managedPostId: item.post.id };
      const own = await w.sold(link, {
        idempotencyKey: 'system-bot-ad-sale:command-1',
      });
      await expect(commit(newDeal(w))).rejects.toThrow('reserved');
      await expect(commit({ existingPlacementId: own.id })).rejects.toThrow(
        'claimed',
      );
    });
  });
});
