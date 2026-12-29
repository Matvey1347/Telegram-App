import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  type Prisma,
  type TelegramAdSalePlacement,
} from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  attachManagedPost,
  updatePlacement,
} from './telegram-ad-sales-placement-editing';
import {
  assertDealEditCanMoveRemoval,
  moveSoldRemovalToPost,
} from './telegram-ad-sales-sold-removal';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const publishedAt = new Date('2026-03-01T09:00:00.000Z');
const after = (hours: number) =>
  new Date(publishedAt.getTime() + hours * 3_600_000);

/** A linked post is removed when the deal says, not when the post said before. */
integration('Sold removal time of a linked post (PostgreSQL)', () => {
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
          email: `sold-removal-${randomUUID()}@example.invalid`,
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
    post: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
    sold: Partial<Prisma.TelegramAdSalePlacementUncheckedCreateInput> = {},
  ) {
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
    const managedPost = await db.telegramManagedPost.create({
      data: {
        ...scope,
        title: 'Ready post',
        text: 'Ready post',
        assignedMemberId: member.id,
        status: 'DRAFT',
        deleteAfterHours: 24,
        ...post,
      },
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
        status: 'RESERVED',
        scheduledAt: publishedAt,
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 10,
        minimumPrice: 0,
        agreedPrice: 10,
        currency: 'UAH',
        deleteAfterHoursSnapshot: 48,
        ...sold,
      },
    });
    const base = {
      prisma,
      workspace: () => Promise.resolve(workspaceId),
      appendPlacementFinancials: (value: unknown) => value as never,
      mapPlacement: (value: unknown) => value as never,
      ensurePlacementBelongsToSale: () =>
        db.telegramAdSalePlacement.findFirstOrThrow({
          where: { id: placement.id },
          include: { managedPost: true },
        }) as never,
      notifyAdDeletionDueWorkChanged: () => undefined,
    };
    const addPostsToGroup = jest.fn(() => Promise.resolve());
    const scheduleManagedPost = jest.fn(() => Promise.resolve());
    return {
      addPostsToGroup,
      scheduleManagedPost,
      scope,
      managedPost,
      placement,
      attach: (dto: Parameters<typeof attachManagedPost>[4]) =>
        attachManagedPost(
          {
            ...base,
            telegramPostGroupsService: {
              ensureAdvertiseSystemGroup: () => Promise.resolve({ id: 'g' }),
              addPostsToGroup,
            } as never,
          },
          userId,
          sale.id,
          placement.id,
          dto,
        ),
      patch: (dto: Parameters<typeof updatePlacement>[4]) =>
        updatePlacement(
          {
            ...base,
            assertPlacementTransition: () => undefined,
            invalidateAvailabilityCache: () => undefined,
            notificationProjector: undefined,
            telegramManagedPostMoveRequestService: {} as never,
            telegramManagedPostPublicationService: {
              scheduleManagedPost,
            } as never,
          },
          userId,
          sale.id,
          placement.id,
          dto,
        ),
      product: (
        name: string,
        format: { hours?: number; permanent?: boolean },
      ) =>
        db.telegramAdProduct.create({
          data: {
            ...scope,
            name,
            deleteAfterHours: format.hours ?? null,
            isPermanent: format.permanent ?? false,
            defaultPricingMode: 'MANUAL',
            currency: 'UAH',
          },
        }),
      post: () =>
        db.telegramManagedPost.findUniqueOrThrow({
          where: { id: managedPost.id },
        }),
      stored: (): Promise<TelegramAdSalePlacement> =>
        db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
    };
  }

  const published: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {
    status: 'PUBLISHED',
    publishedAt,
    deleteAt: after(24),
    telegramMessageIds: ['777001'],
    telegramIdVerificationStatus: 'VERIFIED',
    telegramRemoteStatus: 'PUBLISHED',
  };

  it.each([
    ['longer', { deleteAfterHoursSnapshot: 72 }, 72],
    [
      'permanent',
      { deleteAfterHoursSnapshot: null, isPermanentSnapshot: true },
      null,
    ],
  ])('gives a linked draft the %s sold time', async (_name, sold, hours) => {
    const { attach, managedPost, post } = await world({}, sold);
    await attach({ managedPostId: managedPost.id });
    expect(await post()).toMatchObject({
      deleteAfterHours: hours,
      deleteAt: null,
      scheduleIntentRevision: managedPost.scheduleIntentRevision,
      updatedAt: managedPost.updatedAt,
    });
  });

  it('gives a post without a removal time the sold one', async () => {
    const { attach, managedPost, post } = await world({
      deleteAfterHours: null,
    });
    await attach({ managedPostId: managedPost.id });
    expect((await post()).deleteAfterHours).toBe(48);
  });

  it('leaves the schedule of a scheduled post unchanged', async () => {
    const { attach, managedPost, post } = await world({
      status: 'SCHEDULED',
      scheduledAt: publishedAt,
    });
    await attach({ managedPostId: managedPost.id });
    expect(await post()).toMatchObject({
      status: 'SCHEDULED',
      deleteAfterHours: 48,
      scheduleIntentRevision: managedPost.scheduleIntentRevision,
      updatedAt: managedPost.updatedAt,
    });
  });

  it('moves the deadline of a published post linked by its post', async () => {
    const { attach, managedPost, post, stored } = await world(published);
    await attach({ managedPostId: managedPost.id });
    expect(await post()).toMatchObject({
      deleteAfterHours: 48,
      deleteAt: after(48),
    });
    expect((await stored()).plannedDeleteAt).toEqual(after(48));
  });

  it('moves the deadline of a published post linked by its message', async () => {
    const { attach, post, scope } = await world(published);
    const message = await db.telegramPost.create({
      data: { ...scope, telegramMessageId: '777001', postDate: publishedAt },
    });
    await attach({ telegramPostId: message.id });
    expect(await post()).toMatchObject({
      deleteAfterHours: 48,
      deleteAt: after(48),
    });
  });

  it('keeps the sold terms and post deadline when a format edit is refused after publication', async () => {
    const { managedPost, patch, placement, post, product, stored } =
      await world(published);
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: {
        managedPostId: managedPost.id,
        status: 'PUBLISHED',
        publishedAt,
        plannedDeleteAt: after(48),
      },
    });

    const permanent = await product('Permanent', { permanent: true });
    await expect(
      patch({ telegramAdProductId: permanent.id }),
    ).rejects.toThrow();
    expect(await post()).toMatchObject({
      deleteAfterHours: managedPost.deleteAfterHours,
      deleteAt: managedPost.deleteAt,
    });
    expect((await stored()).plannedDeleteAt).toEqual(after(48));
  });

  it('follows a link changed by an edit, and a repeat changes nothing', async () => {
    const { managedPost, patch, post } = await world({
      status: 'SCHEDULED',
      scheduledAt: publishedAt,
    });
    await patch({ managedPostId: managedPost.id });
    const moved = await post();
    expect(moved.deleteAfterHours).toBe(48);
    await patch({ managedPostId: managedPost.id });
    expect(await post()).toEqual(moved);
  });

  it('keeps the post as it is when nothing is sold or it is already removed', async () => {
    const unsold = await world(published, { deleteAfterHoursSnapshot: null });
    await unsold.attach({ managedPostId: unsold.managedPost.id });
    expect(await unsold.post()).toEqual(unsold.managedPost);

    const removed = await world({
      ...published,
      telegramRemoteStatus: 'AUTO_DELETED',
    });
    await removed.attach({ managedPostId: removed.managedPost.id });
    expect(await removed.post()).toEqual(removed.managedPost);
  });

  it.each(['publishing', 'claimed', 'sending'])(
    'refuses a %s post at once and leaves the sale and the post unchanged',
    async (state) => {
      const { addPostsToGroup, attach, managedPost, post, scope, stored } =
        await world({
          status: state === 'publishing' ? 'PUBLISHING' : 'SCHEDULED',
          scheduledAt: publishedAt,
          ...(state === 'claimed'
            ? {
                deliveryClaimOwner: 'worker',
                deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
              }
            : {}),
        });
      if (state === 'sending')
        await db.telegramManagedPostSendOperation.create({
          data: {
            postId: managedPost.id,
            workspaceId: scope.workspaceId,
            channelId: scope.telegramChannelId,
            sourceType: 'BOT',
            sourceId: 'synthetic',
            ordinal: 0,
            payloadHash: 'synthetic',
            status: 'UNKNOWN',
          },
        });
      await expect(attach({ managedPostId: managedPost.id })).rejects.toThrow(
        'being published right now',
      );
      expect(addPostsToGroup).not.toHaveBeenCalled();
      expect((await stored()).managedPostId).toBeNull();
      expect(await post()).toEqual(managedPost);
    },
  );

  it('moves no schedule when the new post is being published', async () => {
    const first = await world({
      status: 'SCHEDULED',
      scheduledAt: publishedAt,
      deleteAfterHours: 48,
    });
    await db.telegramAdSalePlacement.update({
      where: { id: first.placement.id },
      data: { managedPostId: first.managedPost.id, status: 'SCHEDULED' },
    });
    const { id: publishing } = await db.telegramManagedPost.create({
      data: {
        ...first.scope,
        title: 'Being published',
        text: 'Being published',
        assignedMemberId: first.managedPost.assignedMemberId,
        status: 'PUBLISHING',
        deleteAfterHours: 24,
      },
    });
    await expect(
      first.patch({
        managedPostId: publishing,
        scheduledAt: after(1).toISOString(),
      }),
    ).rejects.toThrow('being published right now');
    expect(first.scheduleManagedPost).not.toHaveBeenCalled();
    expect((await first.stored()).managedPostId).toBe(first.managedPost.id);
  });

  it('saves the new post and its sold removal time before rescheduling it', async () => {
    const first = await world({
      status: 'SCHEDULED',
      scheduledAt: publishedAt,
    });
    await db.telegramAdSalePlacement.update({
      where: { id: first.placement.id },
      data: { managedPostId: first.managedPost.id, status: 'SCHEDULED' },
    });
    const replacement = await db.telegramManagedPost.create({
      data: {
        ...first.scope,
        title: 'Replacement',
        text: 'Replacement',
        assignedMemberId: first.managedPost.assignedMemberId,
        status: 'SCHEDULED',
        scheduledAt: publishedAt,
        deleteAfterHours: 24,
      },
    });
    first.scheduleManagedPost.mockImplementation(async () => {
      expect((await first.stored()).managedPostId).toBe(replacement.id);
      const saved = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: replacement.id },
      });
      expect(saved.deleteAfterHours).toBe(48);
    });
    await first.patch({
      managedPostId: replacement.id,
      scheduledAt: after(1).toISOString(),
    });
    expect(first.scheduleManagedPost).toHaveBeenCalledTimes(1);
  });

  it.each(['attach', 'edit'])(
    'replaces the managed post by the one that sent the message (%s)',
    async (way) => {
      const {
        attach,
        managedPost,
        patch,
        placement,
        post,
        product,
        scope,
        stored,
      } = await world(published);
      await db.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: { managedPostId: managedPost.id },
      });
      const message = await db.telegramPost.create({
        data: { ...scope, telegramMessageId: '777002', postDate: publishedAt },
      });
      const sender = await db.telegramManagedPost.create({
        data: {
          ...scope,
          ...published,
          title: 'Replacement',
          text: 'Replacement',
          assignedMemberId: managedPost.assignedMemberId,
          deleteAfterHours: 24,
          telegramMessageIds: ['777002'],
        },
      });
      const sent = () =>
        db.telegramManagedPost.findUniqueOrThrow({ where: { id: sender.id } });

      await (way === 'attach' ? attach : patch)({ telegramPostId: message.id });
      expect(await stored()).toMatchObject({
        managedPostId: null,
        telegramPostId: message.id,
      });
      expect((await sent()).deleteAt).toEqual(after(48));

      const permanent = await product('Permanent', { permanent: true });
      await expect(
        patch({ telegramAdProductId: permanent.id }),
      ).rejects.toThrow();
      expect(await sent()).toMatchObject({
        deleteAfterHours: 48,
        deleteAt: after(48),
      });
      expect(await post()).toEqual(managedPost);
    },
  );

  it.each([
    ['its own message', { telegramMessageIds: ['777001'] }],
    ['a message while it knows none', { telegramMessageIds: [] }],
  ])('keeps the managed post with %s', async (_name, sent) => {
    const { attach, managedPost, placement, post, scope, stored } = await world(
      { ...published, ...sent },
    );
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { managedPostId: managedPost.id },
    });
    const message = await db.telegramPost.create({
      data: { ...scope, telegramMessageId: '777001', postDate: publishedAt },
    });
    await attach({ telegramPostId: message.id });
    expect((await stored()).managedPostId).toBe(managedPost.id);
    expect((await post()).deleteAfterHours).toBe(48);
  });

  it('keeps the sold time when the price list product changes', async () => {
    const { managedPost, patch, placement, post, product, stored } =
      await world(published);
    const { id } = await product('Two days', { hours: 48 });
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: {
        managedPostId: managedPost.id,
        telegramAdProductId: id,
        deleteAfterHoursSnapshot: 24,
        status: 'PUBLISHED',
        publishedAt,
        plannedDeleteAt: after(24),
      },
    });
    await patch({ telegramAdProductId: id });
    expect(await post()).toMatchObject({
      deleteAfterHours: 24,
      deleteAt: after(24),
    });
    expect((await stored()).plannedDeleteAt).toEqual(after(24));
  });

  it('refuses another sale until the longer sale releases the post', async () => {
    const { attach, managedPost, placement, post } = await world(published);
    const other = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId: placement.workspaceId,
        telegramAdSaleId: placement.telegramAdSaleId,
        telegramChannelId: placement.telegramChannelId,
        managedPostId: managedPost.id,
        status: 'PUBLISHED',
        scheduledAt: publishedAt,
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 10,
        minimumPrice: 0,
        agreedPrice: 10,
        currency: 'UAH',
        deleteAfterHoursSnapshot: 72,
      },
    });
    const before = await post();
    await expect(attach({ managedPostId: managedPost.id })).rejects.toThrow('already sold');
    expect(await post()).toMatchObject({ deleteAfterHours: before.deleteAfterHours, deleteAt: before.deleteAt });
    await db.telegramAdSalePlacement.update({
      where: { id: other.id },
      data: { status: 'CANCELLED' },
    });
    await attach({ managedPostId: managedPost.id });
    expect((await post()).deleteAfterHours).toBe(48);
  });

  it('keeps another sale’s sold time when one sale clears its format', async () => {
    const { managedPost, placement, patch, post, product } = await world({
      deleteAfterHours: 48,
    });
    const format = await product('One day', { hours: 24 });
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: {
        managedPostId: managedPost.id,
        telegramAdProductId: format.id,
        deleteAfterHoursSnapshot: 24,
      },
    });
    await db.telegramAdSalePlacement.create({
      data: {
        workspaceId: placement.workspaceId,
        telegramAdSaleId: placement.telegramAdSaleId,
        telegramChannelId: placement.telegramChannelId,
        managedPostId: managedPost.id,
        status: 'RESERVED',
        scheduledAt: publishedAt,
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 10,
        minimumPrice: 0,
        agreedPrice: 10,
        currency: 'UAH',
        deleteAfterHoursSnapshot: 48,
      },
    });
    await patch({ telegramAdProductId: null, feedDurationHours: null });
    expect((await post()).deleteAfterHours).toBe(48);
  });

  it('rechecks the longest sold time after locking the post', async () => {
    const { managedPost, placement, post } = await world({
      deleteAfterHours: 24,
    });
    const first = await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { managedPostId: managedPost.id },
    });
    const second = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId: placement.workspaceId,
        telegramAdSaleId: placement.telegramAdSaleId,
        telegramChannelId: placement.telegramChannelId,
        managedPostId: managedPost.id,
        status: 'CANCELLED',
        scheduledAt: publishedAt,
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 10,
        minimumPrice: 0,
        agreedPrice: 10,
        currency: 'UAH',
        deleteAfterHoursSnapshot: 72,
      },
    });
    let readDone!: () => void;
    let continueFirst!: () => void;
    const read = new Promise<void>((resolve) => {
      readDone = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      continueFirst = resolve;
    });
    const pending = db.$transaction(async (tx) => {
      let firstRead = true;
      const paused = new Proxy(tx, {
        get(target, key) {
          const value: unknown = Reflect.get(target, key);
          if (key === '$queryRaw' && typeof value === 'function')
            return async (...args: unknown[]) => {
              const result: unknown = await Reflect.apply(value, target, args);
              if (firstRead) {
                firstRead = false;
                readDone();
                await gate;
              }
              return result;
            };
          return typeof value === 'function'
            ? (...args: unknown[]): unknown =>
                Reflect.apply(value, target, args) as unknown
            : value;
        },
      });
      await moveSoldRemovalToPost(paused, first);
    });
    try {
      await read;
      await db.$transaction(async (tx) => {
        const active = await tx.telegramAdSalePlacement.update({
          where: { id: second.id },
          data: { status: 'RESERVED' },
        });
        await moveSoldRemovalToPost(tx, active);
      });
    } finally {
      continueFirst();
    }
    await pending;
    expect((await post()).deleteAfterHours).toBe(72);
  });

  it('refuses another sale linked by the message only', async () => {
    const { attach, managedPost, placement, post, scope } =
      await world(published);
    const message = await db.telegramPost.create({
      data: { ...scope, telegramMessageId: '777001', postDate: publishedAt },
    });
    await db.telegramAdSalePlacement.create({
      data: {
        ...scope,
        telegramAdSaleId: placement.telegramAdSaleId,
        telegramPostId: message.id,
        status: 'PUBLISHED',
        scheduledAt: publishedAt,
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 10,
        minimumPrice: 0,
        agreedPrice: 10,
        currency: 'UAH',
        deleteAfterHoursSnapshot: 72,
      },
    });
    const before = await post();
    await expect(attach({ managedPostId: managedPost.id })).rejects.toThrow('already sold');
    expect(await post()).toMatchObject({ deleteAfterHours: before.deleteAfterHours, deleteAt: before.deleteAt });
  });

  it('refuses a whole deal edit before its first write only when a time has to move', async () => {
    const { managedPost, placement, product, scope } = await world({
      status: 'PUBLISHING',
    });
    const ask = (
      edit: Partial<Parameters<typeof assertDealEditCanMoveRemoval>[3][0]>,
    ) =>
      assertDealEditCanMoveRemoval(
        prisma,
        scope.workspaceId,
        placement.telegramAdSaleId,
        [{ id: placement.id, ...edit }],
      );
    const twoDays = await product('Two days', { hours: 48 });
    const permanent = await product('Permanent', { permanent: true });
    await expect(
      ask({ postAttachment: { managedPostId: managedPost.id } }),
    ).rejects.toThrow('being published right now');
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { managedPostId: managedPost.id, telegramAdProductId: twoDays.id },
    });
    await expect(ask({ telegramAdProductId: permanent.id })).rejects.toThrow(
      'being published right now',
    );
    // The form always sends the format; the same one moves nothing.
    await expect(
      ask({ telegramAdProductId: twoDays.id }),
    ).resolves.toBeUndefined();
    await db.telegramAdProduct.update({
      where: { id: twoDays.id },
      data: { deleteAfterHours: 72 },
    });
    await expect(
      ask({ telegramAdProductId: twoDays.id }),
    ).resolves.toBeUndefined();
    await expect(ask({})).resolves.toBeUndefined();
    await expect(
      ask({ telegramAdProductId: null, feedDurationHours: 72 }),
    ).rejects.toThrow('being published right now');
    await expect(
      ask({ telegramAdProductId: null, isPermanent: true }),
    ).rejects.toThrow('being published right now');
    await db.telegramManagedPost.update({
      where: { id: managedPost.id },
      data: { deleteAfterHours: 48 },
    });
    await expect(
      ask({ telegramAdProductId: twoDays.id, topDurationMinutes: 60 }),
    ).rejects.toThrow('being published right now');
  });

  it('refuses a deal format edit before writes if the post is already published', async () => {
    const { managedPost, placement, scope } = await world(published);
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { managedPostId: managedPost.id, status: 'SCHEDULED' },
    });
    await expect(
      assertDealEditCanMoveRemoval(
        prisma,
        scope.workspaceId,
        placement.telegramAdSaleId,
        [
          {
            id: placement.id,
            telegramAdProductId: null,
            feedDurationHours: 72,
          },
        ],
      ),
    ).rejects.toHaveProperty('status', 409);
  });

  it('corrects a deadline that does not match the sold time', async () => {
    const { attach, managedPost, post } = await world({
      ...published,
      deleteAfterHours: 48,
    });
    await attach({ managedPostId: managedPost.id });
    expect((await post()).deleteAt).toEqual(after(48));
  });

  it('does not wait for a row that a publication is writing', async () => {
    const { attach, managedPost, stored } = await world();
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "TelegramManagedPost" WHERE "id" = ${managedPost.id} FOR NO KEY UPDATE`;
      await expect(attach({ managedPostId: managedPost.id })).rejects.toThrow(
        'being published right now',
      );
    });
    expect((await stored()).managedPostId).toBeNull();
  });
});
