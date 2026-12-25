import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  type Prisma,
  type TelegramAdSalePlacement,
} from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  attachManagedPost,
  updatePlacement,
} from './telegram-ad-sales-placement-editing';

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
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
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
    return {
      scope,
      managedPost,
      placement,
      attach: (dto: Parameters<typeof attachManagedPost>[4]) =>
        attachManagedPost(
          {
            ...base,
            telegramPostGroupsService: {
              ensureAdvertiseSystemGroup: () => Promise.resolve({ id: 'g' }),
              addPostsToGroup: () => Promise.resolve(),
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
            telegramManagedPostPublicationService: {
              scheduleManagedPost: () => Promise.resolve(),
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

  it('marks a scheduled post changed for a check that read the old time', async () => {
    const { attach, managedPost, post } = await world({
      status: 'SCHEDULED',
      scheduledAt: publishedAt,
    });
    await attach({ managedPostId: managedPost.id });
    expect(await post()).toMatchObject({
      status: 'SCHEDULED',
      deleteAfterHours: 48,
      scheduleIntentRevision: managedPost.scheduleIntentRevision + 1,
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

  it('follows a format changed after publication', async () => {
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
    await patch({ telegramAdProductId: permanent.id });
    expect(await post()).toMatchObject({
      deleteAfterHours: null,
      deleteAt: null,
    });
    expect((await stored()).plannedDeleteAt).toBeNull();

    const threeDays = await product('Three days', { hours: 72 });
    await patch({ telegramAdProductId: threeDays.id });
    expect(await post()).toMatchObject({
      deleteAfterHours: 72,
      deleteAt: after(72),
    });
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
      const { attach, managedPost, post, scope, stored } = await world({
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
      expect((await stored()).managedPostId).toBeNull();
      expect(await post()).toEqual(managedPost);
    },
  );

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
