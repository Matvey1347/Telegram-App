import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { TelegramAdPlacementLifecycleService } from './telegram-ad-placement-lifecycle.service';
import { TelegramAdSalesBotCommandExecutorService } from './telegram-ad-sales-bot-command-executor.service';
import { TelegramAdSalesBotReservationService } from './telegram-ad-sales-bot-reservation.service';
import { TelegramAdSalesBulkService } from './telegram-ad-sales-bulk.service';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { reconcileTelegramAdPlacementMetrics } from './telegram-ad-placement-metrics';
import { TelegramAdSalesBotExistingPlacementService } from './telegram-ad-sales-bot-existing-placement.service';
import {
  processDueDeletionBatch,
  retryDeletion,
} from './telegram-ad-sales-placement-deletion';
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
import { cancelPublication } from './telegram-ad-sales-publication-cancellation';
import { deleteSale } from './telegram-ad-sales-sale-records';
import {
  linkPostToAd,
  serializableWithRetry,
} from './telegram-ad-sales-sold-post';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const postDate = new Date('2026-12-01T09:00:00.000Z');
type PlacementData =
  Partial<Prisma.TelegramAdSalePlacementUncheckedCreateInput>;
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
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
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
      client = prisma,
    ) =>
      updatePlacement(
        {
          ...base,
          prisma: client,
          assertPlacementTransition: () => undefined,
          notificationProjector: undefined,
          telegramManagedPostMoveRequestService: {} as never,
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
      getSale: (_: string, id: string) =>
        db.telegramAdSale.findUniqueOrThrow({
          where: { id },
          include: { placements: true, payments: true },
        }),
      recalculateAdvertiserStats: () => Promise.resolve(undefined),
    } as never;
    const checkouts = new TelegramAdSalesCheckoutService(
      prisma,
      members,
      { getRate: () => Promise.resolve(1) } as never,
      { ensureSystemCategories: () => Promise.resolve(undefined) } as never,
      silent as never,
      silent as never,
      sales,
    );
    const checkout = (posts: string[]) =>
      checkouts.create(userId, {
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
      checkouts,
      checkout,
      bulk,
      placements,
      stored,
    };
  }
  /** A client before whose first write of a placement something else happens. */
  function interrupted(meanwhile: () => Promise<unknown>) {
    let ran: Promise<unknown> | undefined;
    const after =
      <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
      async (...args: A) => {
        await (ran ??= meanwhile());
        return call(...args);
      };
    const { telegramAdSalePlacement: rows } = db;
    const replaced: Record<string, unknown> = {
      $transaction: after(db.$transaction.bind(db) as never),
      telegramAdSalePlacement: new Proxy(rows, {
        get: (target, key) =>
          key === 'update'
            ? after(rows.update.bind(rows) as never)
            : (Reflect.get(target, key) as unknown),
      }),
    };
    return new Proxy(db, {
      get: (target, key) =>
        replaced[String(key)] ?? (Reflect.get(target, key) as unknown),
    }) as PrismaService;
  }
  /** Something else happens right after the first such read of a table. */
  function afterRead<K extends string>(
    table: Record<K, (...args: never[]) => unknown>,
    method: K,
    meanwhile: () => Promise<unknown>,
  ) {
    const read = table[method].bind(table) as (args: never) => Promise<unknown>;
    return jest.spyOn(table as never, method as never).mockImplementationOnce(((
      args: never,
    ) =>
      (async () => {
        const found = await read(args);
        await meanwhile();
        return found;
      })()) as never);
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
          const old = await w.sold(
            { publishedAt: postDate, ...placement, ...one(item) },
            deal,
          );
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
      data: {
        ...first,
        id: undefined,
        managedPostId: null,
        creativeSnapshot: undefined,
      },
    });
    await expect(
      w.attach(second, { managedPostId: item.post.id }),
    ).rejects.toThrow(ConflictException);
  });

  it('knows an album by any of its messages', async () => {
    const w = await world();
    const album = async () => {
      const [first, second] = [await w.published(), await w.published()];
      await db.telegramManagedPost.delete({ where: { id: second.post.id } });
      await db.telegramManagedPost.update({
        where: { id: first.post.id },
        data: {
          telegramMessageIds: [first, second].map(
            ({ message }) => message.telegramMessageId,
          ),
        },
      });
      return [first.message.id, second.message.id] as const;
    };
    const [first, second] = await album();
    await w.sold({ status: 'PUBLISHED', telegramPostId: first });
    const next = await w.sold();
    const free = await album();

    const refusals = [
      () => w.attach(next, { telegramPostId: second }),
      () => w.patch(next, { telegramPostId: second }),
      () => w.checkout([second]),
      () => w.bulk([second]),
      () => w.checkout([...free]),
      () => w.bulk([...free]),
    ];
    for (const refused of refusals)
      await expect(refused()).rejects.toThrow(ConflictException);
    expect(await w.placements()).toBe(2);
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
      for (const reason of refused) {
        expect(reason).toBeInstanceOf(ConflictException);
        expect((reason as Error).message).toMatch(
          /already sold|being published/,
        );
      }
      expect(
        await w.placements({
          OR: [
            { managedPostId: item.post.id },
            { telegramPostId: item.message.id },
          ],
        }),
      ).toBe(1);
    }
  }, 30_000);

  it('sells posts of old deals in any order at the same moment', async () => {
    const w = await world();
    for (let round = 0; round < 5; round += 1) {
      const ids: string[] = [];
      for (let index = 0; index < 4; index += 1) {
        const { post, message } = await w.published();
        await w.sold({ status: 'COMPLETED', managedPostId: post.id });
        ids.push(message.id);
      }
      const outcomes = await Promise.allSettled([
        w.checkout(ids),
        w.checkout([...ids].reverse()),
        w.bulk(ids),
        w.bulk([...ids].reverse()),
      ]);
      const refused = outcomes.flatMap((outcome) =>
        outcome.status === 'rejected' ? [outcome.reason as unknown] : [],
      );
      expect(refused).toHaveLength(3);
      for (const reason of refused)
        expect(reason).toBeInstanceOf(ConflictException);
    }
  }, 30_000);

  it('repeats a transaction that was stopped by a deadlock', async () => {
    const w = await world();
    const rows = [await w.sold(), await w.sold()];
    let waiting = 2;
    let bothLocked!: () => void;
    const locked = new Promise<void>((resolve) => (bothLocked = resolve));
    const take = (order: typeof rows) => {
      let attempt = 0;
      return serializableWithRetry(prisma, async (tx) => {
        attempt += 1;
        for (const [index, { id }] of order.entries()) {
          await tx.telegramAdSalePlacement.update({
            where: { id },
            data: { expectedViews: { increment: 1 } },
          });
          if (index || attempt > 1) continue;
          if (!(waiting -= 1)) bothLocked();
          await locked;
        }
      });
    };
    await Promise.all([take(rows), take([...rows].reverse())]);
    for (const row of rows)
      expect((await w.stored(row)).expectedViews).toBe(102);
  });

  it('moves the sold removal time when the bot creates a sale with a post', async () => {
    const w = await world();
    const { post } = await w.published();
    const product = await timedProduct(w);
    await w.checkouts.reserveWithoutPayment(
      userId,
      {
        advertiserName: 'Synthetic advertiser',
        origin: 'DIRECT',
        settlementCurrency: 'UAH',
        financeSkipped: true,
        idempotencyKey: randomUUID(),
        placements: [
          {
            telegramChannelId: w.channel.id,
            scheduledAt: postDate.toISOString(),
            timezone: 'UTC',
            pricingMode: 'MANUAL',
            agreedPrice: 10,
            expectedViews: 100,
            recommendedPrice: 0,
            minimumPrice: 0,
            currency: 'UAH',
            telegramAdProductId: product.id,
          },
        ],
      } as never,
      { managedPostId: post.id },
    );
    const placement = await db.telegramAdSalePlacement.findFirstOrThrow({
      where: { managedPostId: post.id },
    });
    expect(placement.deleteAfterHoursSnapshot).toBe(24);
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: post.id },
        })
      ).deleteAfterHours,
    ).toBe(24);
  });

  it('moves the sold removal time when the bot links an existing placement', async () => {
    const w = await world();
    const { post } = await w.published();
    const placement = await w.sold({ deleteAfterHoursSnapshot: 48 });
    await linkPostToAd(
      prisma,
      { workspaceId: w.workspaceId, placementId: placement.id },
      post.id,
    );
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: post.id },
        })
      ).deleteAfterHours,
    ).toBe(48);
  });

  it('does not bring back a link that was taken off meanwhile', async () => {
    const w = await world();
    const { post } = await w.published();
    const first = await w.sold({ managedPostId: post.id });
    const next = await w.sold();
    const meanwhile = async () => {
      await db.telegramAdSalePlacement.update({
        where: { id: first.id },
        data: { managedPostId: null },
      });
      await w.attach(next, { managedPostId: post.id });
    };
    await w.patch(
      first,
      { managedPostId: post.id, expectedViews: 5 },
      interrupted(meanwhile),
    );
    expect(await w.stored(first)).toMatchObject({
      managedPostId: null,
      expectedViews: 5,
    });
    expect(await w.placements({ managedPostId: post.id })).toBe(1);
  });

  describe('an ad marked as missed with a message', () => {
    async function missed() {
      const w = await world();
      const item = await w.published();
      const old = await w.sold();
      await w.patch(old, {
        status: 'MISSED',
        telegramPostId: item.message.id,
      });
      const next = await w.sold();
      const reconcile = (client = prisma) =>
        new TelegramAdPlacementLifecycleService(
          client,
        ).reconcilePublishedPlacements();
      return { w, item, old, next, reconcile };
    }

    it('stays missed after its post is sold again', async () => {
      const { w, item, old, next, reconcile } = await missed();
      await w.attach(next, { managedPostId: item.post.id });
      await reconcile();
      expect(await w.stored(old)).toMatchObject({
        status: 'MISSED',
        plannedDeleteAt: null,
      });
    });

    it('stays missed when the post is sold during the pass', async () => {
      const { w, item, old, next, reconcile } = await missed();
      const rows = db.telegramAdSalePlacement;
      const find = rows.findMany.bind(rows);
      const spy = jest.spyOn(rows, 'findMany').mockImplementationOnce(((
        args: never,
      ) =>
        (async () => {
          const found = await find(args);
          await w.attach(next, { managedPostId: item.post.id });
          return found;
        })()) as never);
      await reconcile();
      spy.mockRestore();
      expect((await w.stored(old)).status).toBe('MISSED');
    });
  });

  it('does not get its message back from the numbers after the post is sold again', async () => {
    const w = await world();
    const { post } = await w.published();
    const old = await w.sold({ status: 'MISSED', managedPostId: post.id });
    const next = await w.sold();
    const spy = afterRead(db.telegramPost, 'findFirst', () =>
      w.attach(next, { managedPostId: post.id }),
    );
    await reconcileTelegramAdPlacementMetrics(prisma, w.workspaceId, old.id);
    spy.mockRestore();
    expect((await w.stored(old)).telegramPostId).toBeNull();
  });

  it('an ad that nothing removes gives its post back with the deal', async () => {
    const w = await world();
    const item = await w.published();
    const old = await w.sold(
      {
        status: 'PUBLISHED',
        publishedAt: postDate,
        deleteAfterHoursSnapshot: null,
        telegramPostId: item.message.id,
      },
      { status: 'COMPLETED' },
    );
    const next = await w.sold();
    await w.attach(next, { managedPostId: item.post.id });
    const timed = await timedProduct(w);
    await expect(
      w.patch(old, { telegramAdProductId: timed.id }),
    ).rejects.toThrow(ConflictException);
    expect((await w.stored(old)).plannedDeleteAt).toBeNull();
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

  it('gives every one of ten simultaneous changes its turn', async () => {
    const w = await world();
    const ads: Array<{ id: string }> = [];
    for (let index = 0; index < 10; index += 1) ads.push(await w.sold());
    // Each reads all ads and writes one, so only one of them can win at a time.
    await Promise.all(
      ads.map(({ id }) =>
        serializableWithRetry(prisma, async (tx) => {
          await tx.telegramAdSalePlacement.findMany({
            where: { workspaceId: w.workspaceId },
          });
          await new Promise((resolve) => setTimeout(resolve, 30));
          await tx.telegramAdSalePlacement.update({
            where: { id },
            data: { expectedViews: 300 },
          });
        }),
      ),
    );
    expect(await w.placements({ expectedViews: 300 })).toBe(10);
  }, 20_000);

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

  const timedProduct = (w: World) =>
    db.telegramAdProduct.create({
      data: {
        workspaceId: w.workspaceId,
        telegramChannelId: w.channel.id,
        name: '1/24',
        currency: 'UAH',
        defaultPricingMode: 'MANUAL',
        deleteAfterHours: 24,
      },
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
      const refused = jest.fn();
      const remove = jest.fn(async () => {
        if (remove.mock.calls.length === 1)
          await w
            .attach(next, { managedPostId: second.post.id })
            .catch(refused);
      });
      return { w, old, next, remove, refused };
    }

    it('keeps all its posts from being sold while it is being deleted', async () => {
      const { w, old, next, remove, refused } =
        await soldMeanwhile('COMPLETED');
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
      expect(refused).toHaveBeenCalledWith(expect.any(ConflictException));
      expect(remove).toHaveBeenCalledTimes(2);
      expect((await w.stored(next)).managedPostId).toBeNull();
    });

    it('does not cancel a publication sold while the others are cancelled', async () => {
      const { w, old, remove } = await soldMeanwhile('CANCELLED');
      const operations = {
        ...w.base,
        telegramManagedPostMoveService: { deleteManagedPost: remove },
      } as never;
      const placements = await db.telegramAdSalePlacement.findMany({
        where: { telegramAdSaleId: old.telegramAdSaleId },
        orderBy: { scheduledAt: 'asc' },
      });
      const cancel = (id: string) =>
        cancelPublication(operations, userId, old.telegramAdSaleId, id);
      await cancel(placements[0].id);
      // The sale of the second post has already moved its link away.
      await cancel(placements[1].id);
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it('cancels a publication that nobody can sell meanwhile', async () => {
      const w = await world();
      const { post } = await w.published();
      const old = await w.sold({ status: 'CANCELLED', managedPostId: post.id });
      const next = await w.sold();
      const refused = jest.fn();
      const deleteManagedPost = () =>
        w.attach(next, { managedPostId: post.id }).catch(refused);
      await cancelPublication(
        {
          ...w.base,
          telegramManagedPostMoveService: { deleteManagedPost },
        } as never,
        userId,
        old.telegramAdSaleId,
        old.id,
      );
      expect(refused).toHaveBeenCalledWith(expect.any(ConflictException));
      expect(await w.stored(old)).toMatchObject({
        status: 'CANCELLED',
        managedPostId: null,
        lastDeletionAttemptAt: null,
      });
    });

    it('cannot get a removal time by an edit', async () => {
      const { w, old } = await resold();
      const timed = await timedProduct(w);
      await expect(
        w.patch(old, { telegramAdProductId: timed.id }),
      ).rejects.toThrow(ConflictException);
      expect((await w.stored(old)).plannedDeleteAt).toBeNull();
    });

    it('cannot get a removal time while the post is sold', async () => {
      const w = await world();
      const item = await w.published();
      const old = await w.sold(
        {
          status: 'PUBLISHED',
          isPermanentSnapshot: true,
          deleteAfterHoursSnapshot: null,
          publishedAt: postDate,
          telegramPostId: item.message.id,
        },
        { status: 'COMPLETED' },
      );
      const next = await w.sold();
      const timed = await timedProduct(w);
      await expect(
        w.patch(
          old,
          { telegramAdProductId: timed.id },
          interrupted(() => w.attach(next, { managedPostId: item.post.id })),
        ),
      ).rejects.toThrow(ConflictException);
      expect(await w.stored(old)).toMatchObject({
        isPermanentSnapshot: true,
        plannedDeleteAt: null,
      });
    });

    it('gets a removal time when its own link leads to another channel', async () => {
      const w = await world();
      const { post } = await w.published();
      const elsewhere = await db.telegramChannel.create({
        data: { workspaceId: w.workspaceId, title: 'Another channel' },
      });
      const old = await w.sold({
        isPermanentSnapshot: true,
        deleteAfterHoursSnapshot: null,
        managedPostId: post.id,
      });
      await db.telegramManagedPost.update({
        where: { id: post.id },
        data: { telegramChannelId: elsewhere.id },
      });
      const timed = await timedProduct(w);
      await expect(
        w.patch(old, { telegramAdProductId: timed.id }),
      ).rejects.toThrow(ConflictException);
      expect((await w.stored(old)).deleteAfterHoursSnapshot).toBeNull();
    });

    it('cannot get a removal time for a post linked and sold meanwhile', async () => {
      const w = await world();
      const [before, item] = [await w.published(), await w.published()];
      const old = await w.sold(
        {
          status: 'PUBLISHED',
          isPermanentSnapshot: true,
          deleteAfterHoursSnapshot: null,
          publishedAt: postDate,
          telegramPostId: before.message.id,
        },
        { status: 'COMPLETED' },
      );
      const next = await w.sold();
      const timed = await timedProduct(w);
      const meanwhile = async () => {
        await w.attach(old, { telegramPostId: item.message.id });
        await w.attach(next, { managedPostId: item.post.id });
      };
      await expect(
        w.patch(old, { telegramAdProductId: timed.id }, interrupted(meanwhile)),
      ).rejects.toThrow(ConflictException);
      expect((await w.stored(old)).plannedDeleteAt).toBeNull();
    });

    describe('while its running ad is being removed', () => {
      async function due() {
        const w = await world();
        const item = await w.published();
        const old = await w.sold({
          status: 'PUBLISHED',
          publishedAt: postDate,
          plannedDeleteAt: new Date('2026-12-02T09:00:00.000Z'),
          scheduledAt: postDate,
          telegramPostId: item.message.id,
        });
        const next = await w.sold();
        const cancelAndSell = async () => {
          await db.telegramAdSalePlacement.update({
            where: { id: old.id },
            data: { status: 'CANCELLED' },
          });
          await w.attach(next, { managedPostId: item.post.id });
        };
        const remove = jest.fn(() => Promise.resolve({}) as Promise<unknown>);
        const operations = {
          ...w.base,
          getSale: () => Promise.resolve({}),
          deletePublishedPlacement: remove,
        } as never;
        const retry = () =>
          retryDeletion(operations, userId, old.telegramAdSaleId, old.id, {});
        const pass = () => processDueDeletionBatch(operations);
        return { w, item, old, next, cancelAndSell, remove, retry, pass };
      }

      it('a due pass leaves a post that was sold again after it was chosen', async () => {
        const { old, w, cancelAndSell, remove, pass } = await due();
        const spy = afterRead(
          db.telegramAdSalePlacement,
          'findMany',
          cancelAndSell,
        );
        await pass();
        spy.mockRestore();
        expect(remove).not.toHaveBeenCalled();
        expect(await w.stored(old)).toMatchObject({
          status: 'CANCELLED',
          lastDeletionAttemptAt: null,
          lastDeletionError: null,
        });
      });

      it.each(['retry', 'pass'] as const)(
        'by a %s, a cancelled deal does not free the post',
        async (way) => {
          const world = await due();
          const refused = jest.fn();
          world.remove.mockImplementationOnce(() =>
            world.cancelAndSell().catch(refused),
          );
          await world[way]();
          expect(refused).toHaveBeenCalledWith(expect.any(ConflictException));
        },
      );

      it('a second removal is refused and does not free the post', async () => {
        const { remove, retry, cancelAndSell } = await due();
        const refused = jest.fn();
        remove.mockImplementationOnce(async () => {
          remove.mockRejectedValue(new Error('Telegram is unavailable'));
          await retry().catch(refused);
          await cancelAndSell().catch(refused);
        });
        await retry();
        expect(remove).toHaveBeenCalledTimes(1);
        expect(refused.mock.calls).toEqual([
          [expect.any(ConflictException)],
          [expect.any(ConflictException)],
        ]);
      });

      it('the ad does not change its post', async () => {
        const { w, old, remove, retry } = await due();
        const other = await w.published();
        const refused = jest.fn();
        remove.mockImplementationOnce(async () => {
          await w.patch(old, { telegramPostId: null as never }).catch(refused);
          await w.attach(old, { managedPostId: other.post.id }).catch(refused);
        });
        await retry();
        expect(refused).toHaveBeenCalledTimes(2);
      });

      it('a deal that was not deleted keeps what was known before', async () => {
        const { w, old, remove } = await due();
        const known = {
          lastDeletionAttemptAt: postDate,
          lastDeletionError: 'No rights',
        };
        const { updatedAt } = await db.telegramAdSalePlacement.update({
          where: { id: old.id },
          data: known,
        });
        remove.mockRejectedValue(new Error('Telegram is unavailable'));
        await expect(
          deleteSale(
            {
              ...w.base,
              deletePublishedPlacement: remove,
              telegramManagedPostPublicationService: {},
            } as never,
            userId,
            old.telegramAdSaleId,
          ),
        ).rejects.toThrow('unavailable');
        expect(await w.stored(old)).toMatchObject({ ...known, updatedAt });
      });
    });

    describe('while its message is being removed', () => {
      async function removing(outcome: () => Promise<unknown>) {
        const w = await world();
        const item = await w.published();
        const old = await w.sold({
          status: 'COMPLETED',
          publishedAt: postDate,
          telegramPostId: item.message.id,
        });
        const next = await w.sold();
        const sell = () => w.attach(next, { managedPostId: item.post.id });
        const refused = jest.fn();
        const operations = {
          ...w.base,
          getSale: () => Promise.resolve({}),
          deletePublishedPlacement: async () => {
            await sell().catch(refused);
            return outcome();
          },
          recalculateAdvertiserStats: () => Promise.resolve(undefined),
          telegramManagedPostPublicationService: {} as never,
        } as never;
        const ways = {
          'deleting the deal': () =>
            deleteSale(operations, userId, old.telegramAdSaleId),
          'repeating the deletion': () =>
            retryDeletion(operations, userId, old.telegramAdSaleId, old.id, {}),
        };
        return { sell, refused, ways };
      }

      it.each(['deleting the deal', 'repeating the deletion'] as const)(
        'by %s, the post is not sold',
        async (way) => {
          const { refused, ways } = await removing(() => Promise.resolve({}));
          await ways[way]();
          expect(refused).toHaveBeenCalledWith(expect.any(ConflictException));
        },
      );

      it.each(['deleting the deal', 'repeating the deletion'] as const)(
        'by %s, the post is free again if that fails',
        async (way) => {
          const { sell, refused, ways } = await removing(() =>
            Promise.reject(new Error('Telegram is unavailable')),
          );
          await expect(ways[way]()).rejects.toThrow('unavailable');
          expect(refused).toHaveBeenCalled();
          await sell();
        },
      );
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
      const release = jest.fn();
      const assertAvailable = jest.fn().mockResolvedValue(undefined);
      const getSale = (_: string, id: string) =>
        db.telegramAdSale.findUniqueOrThrow({
          where: { id },
          include: { placements: true, payments: true },
        });
      const setStatus = (status: 'CONFIRMED' | 'RESERVED') =>
        jest.fn(async (_: string, id: string) => {
          await db.telegramAdSale.update({ where: { id }, data: { status } });
          return getSale(_, id);
        });
      const sales = {
        getSale,
        confirmSale: setStatus('CONFIRMED'),
        reserveSale: setStatus('RESERVED'),
        attachManagedPost: (
          _: string,
          telegramAdSaleId: string,
          id: string,
          dto: Parameters<typeof attachManagedPost>[4],
        ) => w.attach({ telegramAdSaleId, id } as never, dto),
      };
      const reservations = new TelegramAdSalesBotReservationService(
        prisma,
        w.checkouts,
        sales as never,
      );
      const commit = (extra: object, real = false) =>
        new TelegramAdSalesBotCommandExecutorService(
          prisma,
          w.members,
          sales as never,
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
          { claim, release } as never,
          { assertAvailable } as never,
          (real ? reservations : { reserve }) as never,
        ).commit(userId, {
          commandId: 'command-1',
          deliveryAction: 'SAVE_DRAFT',
          existingManagedPostId: item.post.id,
          ...extra,
        } as never);
      return {
        w,
        item,
        reserve,
        claim,
        release,
        commit,
        assertAvailable,
        sales,
      };
    }
    const newDeal = (w: World) => ({
      channelId: w.channel.id,
      formatName: '1/24',
    });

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

    it('makes no deal for a post sold while the command is checked', async () => {
      const { w, item, commit, assertAvailable } = await bot();
      const next = await w.sold();
      assertAvailable.mockImplementationOnce(() =>
        w.attach(next, { managedPostId: item.post.id }),
      );
      await expect(commit(newDeal(w), true)).rejects.toThrow('already sold');
      const deals = await db.telegramAdSale.count({
        where: { workspaceId: w.workspaceId },
      });
      expect(deals).toBe(1);
    });

    it('confirms no deal for a post sold while the command is checked', async () => {
      const { w, item, claim, commit, assertAvailable, sales } = await bot();
      const [next, free] = [await w.sold(), await w.sold()];
      claim.mockResolvedValue({
        placementId: free.id,
        saleId: free.telegramAdSaleId,
        saleStatus: 'DRAFT',
        channelId: w.channel.id,
        scheduledAt: '2099-01-01T00:00:00.000Z',
        managedPostId: null,
      });
      assertAvailable.mockImplementationOnce(() =>
        w.attach(next, { managedPostId: item.post.id }),
      );
      await expect(
        commit(
          { existingPlacementId: free.id, deliveryAction: 'PUBLISH_NOW' },
          true,
        ),
      ).rejects.toThrow('already sold');
      expect(sales.reserveSale).not.toHaveBeenCalled();
      expect(sales.confirmSale).not.toHaveBeenCalled();
    });

    it('makes a deal with the post and repeats it without a second one', async () => {
      const { w, item, commit } = await bot();
      const command = { ...newDeal(w), scheduledAt: postDate.toISOString() };
      const first = await commit(command, true);
      const again = await commit(command, true);
      expect(again.saleId).toBe(first.saleId);
      expect(await w.stored({ id: first.placementId })).toMatchObject({
        managedPostId: item.post.id,
        telegramPostId: item.message.id,
        status: 'PUBLISHED',
      });
      expect(w.addPostsToGroup).toHaveBeenCalled();
    });

    /** The deal is already made and is chosen in the bot. */
    async function existing() {
      const made = await bot();
      const { w, claim, release } = made;
      const scope = { workspaceId: w.workspaceId };
      const account = await db.telegramUserAccountIntegration.create({
        data: {
          ...scope,
          label: 'offline',
          apiId: '0',
          apiHashEncrypted: 'synthetic',
          apiHashIv: 'synthetic',
          apiHashAuthTag: 'synthetic',
        },
      });
      await db.telegramChannelAdminLink.create({
        data: {
          ...scope,
          telegramChannelId: w.channel.id,
          telegramUserAccountIntegrationId: account.id,
        },
      });
      const service = new TelegramAdSalesBotExistingPlacementService(prisma, {
        resolve: (_: string, placementId: string) =>
          Promise.resolve({ placementId }),
      } as never);
      claim.mockImplementation(service.claim.bind(service));
      release.mockImplementation(service.release.bind(service));
      return made;
    }

    it('gives a published ad the post with its own message', async () => {
      const { w, item, commit } = await existing();
      const before = await w.published();
      const own = await w.sold({
        status: 'PUBLISHED',
        publishedAt: new Date('2026-11-01T09:00:00.000Z'),
        telegramPostId: before.message.id,
      });
      await commit({ existingPlacementId: own.id }, true);
      expect(await w.stored(own)).toMatchObject({
        managedPostId: item.post.id,
        telegramPostId: item.message.id,
        publishedAt: postDate,
      });
    });

    it('releases the claim when a post cannot be linked while publishing', async () => {
      const { w, item, commit, assertAvailable } = await existing();
      const free = await w.sold();
      assertAvailable.mockImplementationOnce(() =>
        db.telegramManagedPost.update({
          where: { id: item.post.id },
          data: { status: 'PUBLISHING' },
        }),
      );
      await expect(
        commit({ existingPlacementId: free.id }, true),
      ).rejects.toThrow(ConflictException);
      expect((await w.stored(free)).attachmentIdempotencyKey).toBeNull();
    });

    it('lets another command take the ad after a lost post', async () => {
      const { w, item, commit, assertAvailable } = await existing();
      const [next, free] = [await w.sold(), await w.sold()];
      const other = await w.published();
      assertAvailable.mockImplementationOnce(() =>
        w.attach(next, { managedPostId: item.post.id }),
      );
      await expect(
        commit({ existingPlacementId: free.id }, true),
      ).rejects.toThrow('already sold');
      await commit(
        {
          commandId: 'command-2',
          existingPlacementId: free.id,
          existingManagedPostId: other.post.id,
        },
        true,
      );
      expect((await w.stored(free)).managedPostId).toBe(other.post.id);
    });
  });
});
