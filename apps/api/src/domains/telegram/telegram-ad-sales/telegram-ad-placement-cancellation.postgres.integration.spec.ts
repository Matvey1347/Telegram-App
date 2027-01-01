import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { settleNativeCancellation } from '../telegram-channels/telegram-managed-post-cancellation-outcome';
import { TelegramManagedPostMoveService } from '../telegram-channels/telegram-managed-post-move.service';
import { cancelNativeManagedPost } from '../telegram-channels/telegram-managed-post-native-cancellation';
import { cancelPlacement } from './telegram-ad-placement-cancellation';
import {
  cancelPublication,
  isCancellationPending,
} from './telegram-ad-sales-publication-cancellation';
import {
  attachManagedPost,
  updatePlacement,
} from './telegram-ad-sales-placement-editing';
import { createPayment } from './telegram-ad-sales-payments';
import { schedulePlacement } from './telegram-ad-sales-publication-lifecycle';
import { deleteSale } from './telegram-ad-sales-sale-records';
import {
  appendPlacementFinancials,
  includeSaleRelations,
  mapPayment,
  mapPlacement,
} from './telegram-ad-sales-sale-projections';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
const when = new Date('2030-01-01T12:00:00Z');

/** Stops one side at an exact point until the test lets it go on. */
function gate() {
  let reach!: () => void;
  let open!: () => void;
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const opened = new Promise<void>((resolve) => (open = resolve));
  const pass = () => {
    reach();
    return opened;
  };
  return { reached, open, pass };
}

/** The transaction has read and written everything, and waits before its commit. */
function pausedBeforeCommit(db: PrismaClient, pass: () => Promise<void>) {
  const $transaction = (
    run: (tx: unknown) => Promise<unknown>,
    options?: object,
  ) =>
    db.$transaction(async (tx) => {
      const result = await run(tx);
      await pass();
      return result;
    }, options);
  return new Proxy(db, {
    get: (target, key) =>
      key === '$transaction'
        ? $transaction
        : (Reflect.get(target, key) as unknown),
  });
}

type Post = { text: string | null; telegramScheduledMessageIds: string[] };

/** The channel's scheduled queue as the original sender sees it. */
function telegram(posts: Post[]) {
  const queue = new Map(
    posts.map(({ text, telegramScheduledMessageIds: [id] }) => [
      id,
      { id, text: text ?? '', date: when.toISOString(), hasMedia: false },
    ]),
  );
  const remove = (params: { messageIds: string[] }): Promise<void> => {
    params.messageIds.forEach((id) => queue.delete(id));
    return Promise.resolve();
  };
  return {
    queue,
    remove,
    historyComplete: true,
    recentPublished: [] as { id: string; text: string; hasMedia: boolean }[],
    deleteScheduledPost: remove,
  };
}

integration('Cancelling a placement with PostgreSQL', () => {
  let db: PrismaClient;
  let userId: string;
  let workspaceId: string;
  let accountId: string;
  let channelId: string;
  let memberId: string;

  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error(
        'This test requires an explicitly named localhost ad_sales_qa_* scratch database',
      );
    }
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
    const marker = randomUUID();
    const user = await db.user.create({
      data: {
        email: `cancel-${marker}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Synthetic QA',
      },
    });
    const workspace = await db.workspace.create({
      data: { name: marker, primaryCurrency: 'USD', timezone: 'UTC' },
    });
    userId = user.id;
    workspaceId = workspace.id;
    const scope = { workspaceId };
    const account = await db.account.create({
      data: { ...scope, name: 'QA cash', currency: 'USD' },
    });
    const channel = await db.telegramChannel.create({
      data: {
        ...scope,
        title: 'Synthetic test channel',
        telegramChatId: '512',
      },
    });
    const member = await db.workspaceMember.create({
      data: { ...scope, userId },
    });
    await db.transactionCategory.create({
      data: {
        ...scope,
        key: 'channel_advertising_revenue',
        name: 'Ad revenue',
        type: 'income',
      },
    });
    [accountId, channelId, memberId] = [account.id, channel.id, member.id];
  });

  afterAll(async () => {
    if (!db) return;
    if (workspaceId) {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: userId } });
    }
    await db.$disconnect();
  });

  let lastMessageId = 800;
  const createPost = () => {
    const messageId = String((lastMessageId += 1));
    return db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: memberId,
        title: 'Ad',
        text: `Ad ${messageId}.`,
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramRemoteStatus: 'SCHEDULED',
        sourceType: 'MTPROTO',
        sourceId: 'original-account',
        telegramScheduledMessageIds: [messageId],
        scheduledAt: when,
      },
    });
  };

  async function createPlacement(
    managedPostId: string | null,
    status: 'RESERVED' | 'SCHEDULED' = 'SCHEDULED',
  ) {
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Synthetic advertiser',
        settlementCurrency: 'USD',
        status: 'CONFIRMED',
      },
    });
    return db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channelId,
        managedPostId,
        status,
        scheduledAt: when,
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 1,
        recommendedPrice: 10,
        minimumPrice: 0,
        agreedPrice: 10,
        currency: 'USD',
      },
    });
  }

  /** The real cancellation, post deletion and reconciliation over a fake Telegram. */
  function setup(...posts: Post[]) {
    const remote = telegram(posts);
    const access = {
      connectedAccount: () => Promise.resolve({}),
      accountCredentials: () => ({}),
      mtprotoChannelReference: (reference: unknown) => reference,
    } as never;
    const mtprotoClient = {
      getScheduledHistory: () => Promise.resolve([...remote.queue.values()]),
      getManagedPostMessages: () =>
        Promise.resolve({
          recentPublishedComplete: remote.historyComplete,
          recentPublished: remote.recentPublished,
        }),
      deleteScheduledPost: (params: { messageIds: string[] }) =>
        remote.deleteScheduledPost(params),
    } as never;
    const prisma = db as PrismaService;
    const publication = {
      scheduleManagedPost: () => Promise.resolve(),
      cancelScheduledManagedPost: (
        scope: string,
        post: Parameters<typeof cancelNativeManagedPost>[2],
      ) =>
        cancelNativeManagedPost(
          { prisma, mtprotoClient, access, logger: {} as never },
          scope,
          post,
        ),
      settleNativeCancellation: (scope: string, id: string, own?: string) =>
        settleNativeCancellation(
          { prisma, mtprotoClient, access },
          scope,
          id,
          own,
        ),
    };
    const none = {} as never;
    const moves = new TelegramManagedPostMoveService(
      prisma,
      mtprotoClient,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      access,
      { createManagedPostRevision: () => Promise.resolve() } as never,
      none,
      publication as never,
      none,
    );
    const operations = {
      prisma: db,
      workspace: () => Promise.resolve(workspaceId),
      invalidateAvailabilityCache: () => undefined,
      notifyAdDeletionDueWorkChanged: () => undefined,
      recalculateAdvertiserStats: () => Promise.resolve(),
      assertPlacementTransition: () => undefined,
      appendPlacementFinancials: (placement: unknown): unknown =>
        appendPlacementFinancials(undefined, placement),
      mapPlacement: (placement: unknown): unknown =>
        mapPlacement(undefined, placement),
      mapPayment: (payment: Parameters<typeof mapPayment>[1]) =>
        mapPayment(undefined, payment),
      getSaleDetails: (scope: string, id: string) =>
        db.telegramAdSale.findFirstOrThrow({
          where: { id, workspaceId: scope },
          include: includeSaleRelations(undefined),
        }),
      ensurePlacementBelongsToSale: (scope: string, sale: string, id: string) =>
        db.telegramAdSalePlacement.findFirstOrThrow({
          where: { id, workspaceId: scope, telegramAdSaleId: sale },
          include: { managedPost: true },
        }),
      resolveRateToPrimary: () =>
        Promise.resolve({ primaryCurrency: 'USD', rate: 1 }),
      resolveSystemCategory: (scope: string, key: string) =>
        db.transactionCategory.findFirstOrThrow({
          where: { workspaceId: scope, key },
        }),
      telegramPostGroupsService: {
        ensureAdvertiseSystemGroup: () => Promise.resolve({ id: 'group' }),
        addPostsToGroup: () => Promise.resolve(),
      },
      telegramManagedPostPublicationService: publication,
      telegramManagedPostMoveService: moves,
      botConfirmation: { sendScheduledOnce: () => Promise.resolve() },
    };
    type Target = { id: string; telegramAdSaleId: string };
    const with_ = (prismaClient?: PrismaClient) =>
      ({ ...operations, prisma: prismaClient ?? db }) as never;
    return {
      remote,
      operations: with_(),
      cancel: ({ id, telegramAdSaleId }: Target, client?: PrismaClient) =>
        cancelPlacement(with_(client), userId, telegramAdSaleId, id),
      pay: ({ id, telegramAdSaleId }: Target, client?: PrismaClient) =>
        createPayment(with_(client), userId, telegramAdSaleId, {
          accountId,
          amount: 10,
          currency: 'USD',
          paidAt: '2026-12-01T10:00:00Z',
          allocations: [{ placementId: id, amount: 10 }],
        }),
    };
  }

  /** What the database holds for one placement, its money and its post. */
  async function stored(placement: { id: string }, postId: string) {
    const row = await db.telegramAdSalePlacement.findUniqueOrThrow({
      where: { id: placement.id },
      include: { cancellation: true, paymentAllocations: true },
    });
    const post = await db.telegramManagedPost.findUnique({
      where: { id: postId },
    });
    const receipts = await db.transaction.count({
      where: {
        telegramAdSalePayment: { telegramAdSaleId: row.telegramAdSaleId },
      },
    });
    return {
      status: row.status,
      linked: row.managedPostId,
      running: row.cancellation !== null,
      allocations: row.paymentAllocations.length,
      payments: await db.telegramAdSalePayment.count({
        where: { telegramAdSaleId: row.telegramAdSaleId },
      }),
      receipts,
      post: post && { status: post.status, claim: post.deliveryClaimOwner },
    };
  }
  const paidAndWaiting = (postId: string) => ({
    status: 'SCHEDULED',
    linked: postId,
    running: false,
    allocations: 1,
    payments: 1,
    receipts: 1,
    post: { status: 'SCHEDULED', claim: null },
  });
  const cancelledUnpaid = {
    status: 'CANCELLED',
    linked: null,
    running: false,
    allocations: 0,
    payments: 0,
    receipts: 0,
    post: null,
  };
  const waitingUnpaid = (postId: string) => ({
    ...paidAndWaiting(postId),
    allocations: 0,
    payments: 0,
    receipts: 0,
  });
  const conflict = { status: 409 };

  // #287: the post was deleted together with the only trace of its send.
  it('keeps the ad and its post while the send is not confirmed', async () => {
    const post = await createPost();
    await db.telegramManagedPostSendOperation.create({
      data: {
        postId: post.id,
        workspaceId,
        channelId,
        sourceType: 'BOT',
        sourceId: 'synthetic-bot',
        ordinal: 0,
        payloadHash: 'fixture',
        status: 'STARTED',
        startedAt: new Date(),
      },
    });
    const placement = await createPlacement(post.id);
    const t = setup(post);
    const { telegramAdSaleId } = placement;
    for (const cancel of [
      () => t.cancel(placement),
      () =>
        cancelPublication(t.operations, userId, telegramAdSaleId, placement.id),
    ])
      await expect(cancel()).rejects.toMatchObject({
        status: 409,
        response: { code: 'TELEGRAM_POST_SEND_UNCONFIRMED' },
      });
    expect(await stored(placement, post.id)).toEqual(waitingUnpaid(post.id));
    expect(
      await db.telegramManagedPostSendOperation.count({
        where: { postId: post.id },
      }),
    ).toBe(1);
    expect(t.remote.queue.size).toBe(1);
  });

  describe('one payment against one cancellation', () => {
    it('paid first: the cancellation is refused and the post stays', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const t = setup(post);
      await t.pay(placement);
      await expect(t.cancel(placement)).rejects.toThrow('Paid placement');
      expect(await stored(placement, post.id)).toEqual(paidAndWaiting(post.id));
      expect(t.remote.queue.size).toBe(1);
    });

    it('cancelled first: the payment is refused', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const t = setup(post);
      await t.cancel(placement);
      await expect(t.pay(placement)).rejects.toThrow(
        'A cancelled placement cannot take a payment',
      );
      expect(await stored(placement, post.id)).toEqual(cancelledUnpaid);
      expect(t.remote.queue.size).toBe(0);
    });

    it('paid while the post is being taken off: the payment is refused', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const t = setup(post);
      const g = gate();
      t.remote.deleteScheduledPost = async (params) => {
        await g.pass();
        await t.remote.remove(params);
      };
      const cancelling = t.cancel(placement);
      await g.reached;
      await expect(t.pay(placement)).rejects.toMatchObject(conflict);
      g.open();
      await cancelling;
      expect(await stored(placement, post.id)).toEqual(cancelledUnpaid);
    });

    it('the cancellation commits while the payment is still open: only the cancellation passes', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const t = setup(post);
      const g = gate();
      const paying = t.pay(placement, pausedBeforeCommit(db, g.pass));
      const paid = expect(paying).rejects.toMatchObject(conflict);
      await g.reached;
      await t.cancel(placement);
      g.open();
      await paid;
      expect(await stored(placement, post.id)).toEqual(cancelledUnpaid);
    });

    it('the payment commits while the cancellation is still starting: only the payment passes', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const t = setup(post);
      const g = gate();
      const cancelling = t.cancel(placement, pausedBeforeCommit(db, g.pass));
      const cancelled = expect(cancelling).rejects.toMatchObject(conflict);
      await g.reached;
      await t.pay(placement);
      g.open();
      await cancelled;
      expect(await stored(placement, post.id)).toEqual(paidAndWaiting(post.id));
      expect(t.remote.queue.size).toBe(1);
    });
  });

  it('a second cancellation is refused while the first runs, and a failed first one changes nothing', async () => {
    const post = await createPost();
    const placement = await createPlacement(post.id);
    const t = setup(post);
    const g = gate();
    t.remote.deleteScheduledPost = async () => {
      await g.pass();
      throw new Error('Lost reply');
    };
    const first = expect(t.cancel(placement)).rejects.toMatchObject(conflict);
    await g.reached;
    await expect(t.cancel(placement)).rejects.toThrow(
      'already being cancelled',
    );
    g.open();
    await first;
    // The message is still queued, so the post was given back to publication.
    expect(await stored(placement, post.id)).toEqual(waitingUnpaid(post.id));
    const { updatedAt } = await db.telegramAdSalePlacement.findUniqueOrThrow({
      where: { id: placement.id },
    });
    expect(updatedAt).toEqual(placement.updatedAt);
  });

  it('finishes when Telegram removed the message but its answer was lost', async () => {
    const post = await createPost();
    const placement = await createPlacement(post.id);
    const t = setup(post);
    t.remote.deleteScheduledPost = async (params) => {
      await t.remote.remove(params);
      throw new Error('Lost reply');
    };
    await t.cancel(placement);
    expect(await stored(placement, post.id)).toEqual(cancelledUnpaid);
  });

  it('never calls a placement ready while the fate of its post is unknown', async () => {
    const post = await createPost();
    const placement = await createPlacement(post.id);
    const t = setup(post);
    t.remote.historyComplete = false;
    t.remote.deleteScheduledPost = async (params) => {
      await t.remote.remove(params);
      throw new Error('Lost reply');
    };
    await expect(t.cancel(placement)).rejects.toThrow('not confirmed');
    const left = await stored(placement, post.id);
    expect(left).toMatchObject({ status: 'SCHEDULED', running: true });
    expect(left.post?.claim).toMatch(/^native-cancel:/);
    await expect(t.pay(placement)).rejects.toMatchObject(conflict);
    // Later the history can be read in full: cancelling again finishes.
    t.remote.historyComplete = true;
    await db.telegramManagedPost.update({
      where: { id: post.id },
      data: { updatedAt: new Date(Date.now() - 10 * 60_000) },
    });
    await t.cancel(placement);
    expect(await stored(placement, post.id)).toEqual(cancelledUnpaid);
  });

  it('keeps a sale while cancellation is uncertain and deletes it after recovery', async () => {
    const post = await createPost();
    const placement = await createPlacement(post.id);
    const t = setup(post);
    t.remote.historyComplete = false;
    t.remote.deleteScheduledPost = async (params) => {
      await t.remote.remove(params);
      throw new Error('Lost reply');
    };
    const removeSale = () =>
      deleteSale(t.operations, userId, placement.telegramAdSaleId);
    await expect(removeSale()).rejects.toMatchObject({ status: 409 });
    expect(
      await db.telegramAdSale.findUnique({
        where: { id: placement.telegramAdSaleId },
      }),
    ).not.toBeNull();
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: post.id },
        })
      ).deliveryClaimOwner,
    ).toMatch(/^native-cancel:/);
    t.remote.historyComplete = true;
    await db.telegramManagedPost.update({
      where: { id: post.id },
      data: { updatedAt: new Date(Date.now() - 10 * 60_000) },
    });
    await expect(removeSale()).resolves.toMatchObject({
      id: placement.telegramAdSaleId,
    });
    expect(
      await db.telegramAdSale.findUnique({
        where: { id: placement.telegramAdSaleId },
      }),
    ).toBeNull();
    expect(
      await db.telegramManagedPost.findUnique({ where: { id: post.id } }),
    ).toBeNull();
  });

  it('deletes a sale when Telegram removed the schedule but its reply was lost', async () => {
    const post = await createPost();
    const placement = await createPlacement(post.id);
    const t = setup(post);
    t.remote.deleteScheduledPost = async (params) => {
      await t.remote.remove(params);
      throw new Error('Lost reply');
    };
    await expect(
      deleteSale(t.operations, userId, placement.telegramAdSaleId),
    ).resolves.toMatchObject({ id: placement.telegramAdSaleId });
    expect(
      await db.telegramManagedPost.findUnique({ where: { id: post.id } }),
    ).toBeNull();
  });

  it('finishes a cancellation whose process died after the post was deleted', async () => {
    const post = await createPost();
    const placement = await createPlacement(post.id);
    await db.telegramManagedPost.delete({ where: { id: post.id } });
    await db.telegramAdPlacementCancellation.create({
      data: {
        placementId: placement.id,
        owner: 'dead',
        retryAfter: new Date(0),
      },
    });
    await setup().cancel(placement);
    expect(await stored(placement, post.id)).toEqual(cancelledUnpaid);
  });

  it('keeps a post that another placement still needs, and deletes it with the last one', async () => {
    const post = await createPost();
    const [mine, other] = [
      await createPlacement(post.id),
      await createPlacement(post.id),
    ];
    const t = setup(post);
    await t.pay(other);
    await t.cancel(mine);
    expect(await stored(mine, post.id)).toMatchObject({
      status: 'CANCELLED',
      linked: null,
      post: { status: 'SCHEDULED', claim: null },
    });
    expect(await stored(other, post.id)).toEqual(paidAndWaiting(post.id));

    const shared = await createPost();
    const pair = [
      await createPlacement(shared.id),
      await createPlacement(shared.id),
    ];
    const u = setup(shared);
    for (const placement of pair) await u.cancel(placement);
    for (const placement of pair)
      expect(await stored(placement, shared.id)).toEqual(cancelledUnpaid);
  });

  it('keeps the new post of a placement that got one while the old was being taken off', async () => {
    const [oldPost, newPost] = [await createPost(), await createPost()];
    const placement = await createPlacement(oldPost.id);
    const other = await createPlacement(null);
    const t = setup(oldPost, newPost);
    const g = gate();
    t.remote.deleteScheduledPost = async (params) => {
      await g.pass();
      await t.remote.remove(params);
    };
    const edit = (
      { id, telegramAdSaleId }: typeof placement,
      managedPostId: string,
    ) =>
      updatePlacement(t.operations, userId, telegramAdSaleId, id, {
        managedPostId,
      });
    const cancelling = expect(t.cancel(placement)).rejects.toMatchObject(
      conflict,
    );
    await g.reached;
    // The post on its way out cannot be given to another placement.
    await expect(edit(other, oldPost.id)).rejects.toThrow('already sold');
    const attach = (
      { id, telegramAdSaleId }: typeof placement,
      managedPostId: string,
    ) =>
      attachManagedPost(
        {
          ...(t.operations as object),
          telegramPostGroupsService: {
            ensureAdvertiseSystemGroup: () => Promise.resolve({ id: 'group' }),
            addPostsToGroup: () => Promise.resolve(),
          },
          notifyAdDeletionDueWorkChanged: () => undefined,
        } as never,
        userId,
        telegramAdSaleId,
        id,
        { managedPostId },
      );
    await expect(attach(other, oldPost.id)).rejects.toThrow('already sold');
    // An edit does not swap a post that is on its way out; attaching another one does.
    await expect(edit(placement, newPost.id)).rejects.toMatchObject(conflict);
    await attach(placement, newPost.id);
    g.open();
    await cancelling;
    expect(await stored(placement, newPost.id)).toEqual(
      waitingUnpaid(newPost.id),
    );
    expect(
      await db.telegramManagedPost.findUnique({ where: { id: oldPost.id } }),
    ).toBeNull();
  });

  it('scheduling and linking that end after the cancellation do not bring the placement back', async () => {
    const [post, late] = [await createPost(), await createPost()];
    const placement = await createPlacement(post.id, 'RESERVED');
    const t = setup(post, late);
    const g = gate();
    // The post waits in Telegram's own queue, so its time is moved.
    Object.assign(t.operations as object, {
      telegramManagedPostMoveRequestService: { request: g.pass },
    });
    const scheduling = expect(
      schedulePlacement(
        t.operations,
        userId,
        placement.telegramAdSaleId,
        placement.id,
        // A new time: a post that already waits for this one is not scheduled again.
        { scheduledAt: '2030-01-01T13:00:00.000Z' },
      ),
    ).rejects.toThrow('cancelled or changed meanwhile');
    await g.reached;
    const h = gate();
    const linking = expect(
      updatePlacement(
        {
          ...(t.operations as object),
          prisma: new Proxy(db, {
            get: (target, key) =>
              key === '$transaction'
                ? async (...args: Parameters<typeof db.$transaction>) => {
                    await h.pass();
                    return db.$transaction(...args);
                  }
                : (Reflect.get(target, key) as unknown),
          }),
        } as never,
        userId,
        placement.telegramAdSaleId,
        placement.id,
        { managedPostId: late.id },
      ),
    ).rejects.toThrow('cancelled or changed meanwhile');
    await h.reached;
    await t.cancel(placement);
    g.open();
    h.open();
    await Promise.all([scheduling, linking]);
    expect(await stored(placement, post.id)).toEqual(cancelledUnpaid);
  });

  describe('cancelling the publications of a deal', () => {
    const publicationOf = (row: { id: string; telegramAdSaleId: string }) =>
      [userId, row.telegramAdSaleId, row.id] as const;

    it('takes the waiting post off Telegram and cancels its placement', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const { operations, remote } = setup(post);

      await cancelPublication(operations, ...publicationOf(placement));

      expect(remote.queue.size).toBe(0);
      expect(await stored(placement, post.id)).toMatchObject({
        status: 'CANCELLED',
        linked: null,
      });
    });

    it('keeps a post that went out before its turn came', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const { operations } = setup(post);
      await db.telegramManagedPost.update({
        where: { id: post.id },
        data: { status: 'PUBLISHED', telegramMessageIds: ['77'] },
      });

      await expect(
        cancelPublication(operations, ...publicationOf(placement)),
      ).rejects.toThrow('already published');

      expect(await stored(placement, post.id)).toMatchObject({
        status: 'SCHEDULED',
        linked: post.id,
      });
      const kept = await db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placement.id },
      });
      expect(kept.lastDeletionAttemptAt).toBeNull();
    });

    const started = new Date(Date.now() - 10 * 60_000);
    const minutesAgo = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000);
    const hold = (id: string, since: Date) =>
      db.telegramAdSalePlacement.update({
        where: { id },
        data: { lastDeletionAttemptAt: since },
      });

    it('takes over the hold its stopped run left and removes the post', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const { operations, remote } = setup(post);
      await hold(placement.id, minutesAgo(2));

      await cancelPublication(operations, ...publicationOf(placement), started);

      expect(remote.queue.size).toBe(0);
      const row = await db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placement.id },
      });
      expect(row).toMatchObject({
        status: 'CANCELLED',
        managedPostId: null,
        lastDeletionAttemptAt: null,
      });
    });

    it('waits for a removal that began before its own work', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const { operations, remote } = setup(post);
      await hold(placement.id, minutesAgo(2));

      const refused = await cancelPublication(
        operations,
        ...publicationOf(placement),
        minutesAgo(1),
      ).catch((error: unknown) => error);

      expect(isCancellationPending(refused)).toBe(true);
      expect(remote.queue.size).toBe(1);
    });

    it.each([
      ['waits while the stopped cancellation may still be running', 1],
      ['finishes a cancellation stopped after it had asked Telegram', 4],
    ])('%s', async (_name, age) => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const { operations, remote } = setup(post);
      await db.$executeRaw`UPDATE "TelegramManagedPost" SET "deliveryClaimOwner" = ${`native-cancel:${randomUUID()}`}, "updatedAt" = ${minutesAgo(age)} WHERE id = ${post.id}`;

      const result = await cancelPublication(
        operations,
        ...publicationOf(placement),
        started,
      ).catch((error: unknown) => error);

      const done = age > 3;
      expect(isCancellationPending(result)).toBe(!done);
      expect(remote.queue.size).toBe(done ? 0 : 1);
      expect((await stored(placement, post.id)).status).toBe(
        done ? 'CANCELLED' : 'SCHEDULED',
      );
    });

    it('leaves a placement that got a post meanwhile, so the post is not lost', async () => {
      const post = await createPost();
      const placement = await createPlacement(null, 'RESERVED');
      const { operations } = setup(post);
      const placements = db.telegramAdSalePlacement;
      const client = {
        ...(operations as object),
        prisma: {
          telegramAdSalePlacement: {
            findFirst: async (args: never) => {
              const row = await placements.findFirst(args);
              await placements.update({
                where: { id: placement.id },
                data: { managedPostId: post.id },
              });
              return row;
            },
            updateMany: (args: never) => placements.updateMany(args),
          },
        },
      } as never;

      await expect(
        cancelPublication(client, ...publicationOf(placement)),
      ).rejects.toThrow('changed while');

      expect(await stored(placement, post.id)).toMatchObject({
        status: 'RESERVED',
        linked: post.id,
      });
    });

    it('finishes a placement whose post was removed before a restart', async () => {
      const post = await createPost();
      const placement = await createPlacement(post.id);
      const { operations } = setup();
      await db.telegramManagedPost.delete({ where: { id: post.id } });

      await cancelPublication(operations, ...publicationOf(placement));

      expect(await stored(placement, post.id)).toMatchObject({
        status: 'CANCELLED',
      });
    });
  });
});
