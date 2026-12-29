import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { readDashboardCalendar } from '../telegram-channels/telegram-dashboard-calendar';
import { slotsOutsideAdTops } from '../telegram-channels/telegram-ad-tops';
import { TelegramChannelWorkbookDataService } from '../telegram-channels/telegram-channel-workbook-data.service';
import { TelegramAdPlacementLifecycleService } from './telegram-ad-placement-lifecycle.service';
import { reconcileTelegramAdPlacementMetrics } from './telegram-ad-placement-metrics';
import { TelegramAdSaleBotNotificationService } from './telegram-ad-sale-bot-notification.service';
import { deletePublishedPlacement } from './telegram-ad-sales-placement-deletion';
import {
  createManagedPostFromPlacement,
  detachManagedPost,
  updatePlacement,
} from './telegram-ad-sales-placement-editing';
import { cancelPlacement } from './telegram-ad-placement-cancellation';
import { reconcileSale } from './telegram-ad-sales-publication-lifecycle';
import { TelegramAdSalesAvailabilityReader } from './telegram-ad-sales-availability-reader';
import { assertOwnPosts } from './telegram-ad-sales-own-posts';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import { TelegramAdSalesSaleReadService } from './telegram-ad-sales-sale-read.service';
import {
  appendPlacementFinancials,
  getSaleDetails,
  includeSaleRelations,
  mapPlacement,
} from './telegram-ad-sales-sale-projections';
import {
  loadAdPublicationPlacement,
  publishAdPlacement,
  reconcileAdPlacement,
} from './telegram-ad-single-placement-publication';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const FOREIGN_VIEWS = 987654;
const foreignPublishedAt = new Date('2026-03-01T09:41:07.000Z');

/** A sale must neither link nor show, count or change a post of another place. */
integration.each(['workspace', 'channel'])('Ad sale and a post of another %s (PostgreSQL)', (another) => {
  let db: PrismaClient;
  let prisma: PrismaService;
  const workspaceIds: string[] = [];
  let userId: string;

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
          email: `ad-sale-posts-${randomUUID()}@example.invalid`,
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

  async function tenant(
    label: string,
    viewsCount: number,
    sameWorkspaceId?: string,
  ) {
    const workspaceId =
      sameWorkspaceId ??
      (
        await db.workspace.create({
          data: { name: `${label} workspace`, primaryCurrency: 'UAH' },
        })
      ).id;
    if (!sameWorkspaceId) workspaceIds.push(workspaceId);
    const member = await db.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId, userId } },
      create: { workspaceId, userId },
      update: {},
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: `${label} channel` },
    });
    const scope = { workspaceId, telegramChannelId: channel.id };
    const telegramPost = await db.telegramPost.create({
      data: {
        ...scope,
        telegramMessageId: '777001',
        text: `${label} text`,
        postDate: foreignPublishedAt,
        viewsCount,
        reactionsCount: viewsCount,
      },
    });
    const managedPost = await db.telegramManagedPost.create({
      data: {
        ...scope,
        title: `${label} title`,
        text: `${label} text`,
        assignedMemberId: member.id,
        status: 'PUBLISHED',
        publishedAt: foreignPublishedAt,
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: ['777001'],
        telegramMessageUrls: [`https://t.me/${label}/777001`],
        telegramRemoteStatus: 'PUBLISHED',
        lastError: `${label} error`,
      },
    });
    return { ...scope, telegramPost, managedPost };
  }

  async function world(link: 'none' | 'foreign' = 'none') {
    const own = await tenant('OWN', 5);
    const foreign = await tenant(
      'FOREIGN',
      FOREIGN_VIEWS,
      another === 'channel' ? own.workspaceId : undefined,
    );
    const { workspaceId, telegramChannelId } = own;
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
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId,
        status: 'SCHEDULED',
        scheduledAt: new Date('2026-12-03T10:00:00.000Z'),
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 10,
        minimumPrice: 0,
        agreedPrice: 10,
        currency: 'UAH',
        deleteAfterHoursSnapshot: 24,
        ...(link === 'foreign'
          ? {
              managedPostId: foreign.managedPost.id,
              telegramPostId: foreign.telegramPost.id,
            }
          : {}),
      },
    });
    const details = (scope: string, id: string) =>
      getSaleDetails(
        { prisma, includeSaleRelations: () => includeSaleRelations(undefined) },
        scope,
        id,
      );
    const base = {
      prisma,
      workspace: () => Promise.resolve(workspaceId),
      appendPlacementFinancials: (value: unknown) =>
        appendPlacementFinancials(undefined, value) as never,
      mapPlacement: (value: unknown) => mapPlacement(undefined, value) as never,
      getSaleDetails: details,
      notifyAdDeletionDueWorkChanged: () => undefined,
      invalidateAvailabilityCache: () => undefined,
      // Taking off a foreign post would fail here.
      telegramManagedPostMoveService: {} as never,
      telegramManagedPostMoveRequestService: {} as never,
      telegramManagedPostPublicationService: {} as never,
    };
    const patch = (dto: Parameters<typeof updatePlacement>[4]) =>
      updatePlacement(
        {
          ...base,
          ensurePlacementBelongsToSale: () =>
            TelegramAdSalesService.prototype[
              'ensurePlacementBelongsToSale'
            ].call({ prisma }, workspaceId, sale.id, placement.id) as never,
          assertPlacementTransition: () => undefined,
          notificationProjector: undefined,
        },
        userId,
        sale.id,
        placement.id,
        dto,
      );
    const stored = () =>
      db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placement.id },
      });
    return { own, foreign, sale, placement, base, details, patch, stored };
  }

  const expectNothingForeign = (
    value: unknown,
    foreign: { managedPost: { id: string }; telegramPost: { id: string } },
  ) => {
    const text = JSON.stringify(value);
    expect(text).not.toContain(foreign.managedPost.id);
    expect(text).not.toContain(foreign.telegramPost.id);
    expect(text).not.toContain('FOREIGN');
    // Whole numbers only: a generated id may contain the same digits.
    expect(text).not.toMatch(
      new RegExp(`(?<![a-z0-9])(${FOREIGN_VIEWS}|777001)(?![a-z0-9])`, 'iu'),
    );
    expect(text).not.toContain(foreignPublishedAt.toISOString());
  };

  const listed = async (workspaceId: string) =>
    (
      await new TelegramAdSalesSaleReadService(
        prisma,
        {} as never,
        {} as never,
        {
          require: () => Promise.resolve({ workspaceId, memberId: 'member' }),
          can: () => Promise.resolve(true),
        } as never,
      ).listSales(userId, {})
    ).items;

  it('refuses to link a foreign post and links an own one', async () => {
    const { own, foreign, patch, stored } = await world();

    await expect(
      patch({ managedPostId: foreign.managedPost.id }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      patch({ telegramPostId: foreign.telegramPost.id }),
    ).rejects.toThrow(NotFoundException);
    expect(await stored()).toMatchObject({
      managedPostId: null,
      telegramPostId: null,
    });

    const { workspaceId } = own;
    const otherChannel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Other channel' },
    });
    const otherPost = await db.telegramPost.create({
      data: {
        workspaceId,
        telegramChannelId: otherChannel.id,
        telegramMessageId: '1',
        postDate: foreignPublishedAt,
      },
    });
    await expect(patch({ telegramPostId: otherPost.id })).rejects.toThrow(
      NotFoundException,
    );

    await patch({
      managedPostId: own.managedPost.id,
      telegramPostId: own.telegramPost.id,
    });
    expect(await stored()).toMatchObject({
      managedPostId: own.managedPost.id,
      telegramPostId: own.telegramPost.id,
    });
  });

  it('returns the managed post that replaces the current one', async () => {
    const { own, stored } = await world();
    const placement = await stored();
    const { id, status, scheduledAt } = own.managedPost;
    const dto = { managedPostId: id };
    expect(await assertOwnPosts(prisma, placement, dto)).toEqual({
      id,
      status,
      scheduledAt,
    });
    expect(
      await assertOwnPosts(prisma, { ...placement, managedPostId: id }, dto),
    ).toBeUndefined();
  });

  it('shows nothing of a foreign post that is already linked', async () => {
    const { own, foreign, sale, details } = await world('foreign');
    const { workspaceId } = own;

    const items = await listed(workspaceId);
    expect(items).toHaveLength(1);
    expectNothingForeign(items, foreign);

    const detail = await details(workspaceId, sale.id);
    expect(detail.placements).toHaveLength(1);
    expectNothingForeign(detail, foreign);
    expectNothingForeign(
      mapPlacement(
        undefined,
        (
          await db.telegramAdSale.findUniqueOrThrow({
            where: { id: sale.id },
            include: includeSaleRelations(undefined),
          })
        ).placements[0],
      ),
      foreign,
    );

    const message = await new TelegramAdSaleBotNotificationService(
      prisma,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      {} as never,
    ).preview(userId, sale.id);
    expect(message.state).toBe('scheduled');
    expectNothingForeign(message, foreign);
  });

  it('exports nothing of a foreign post to the channel workbook', async () => {
    const { own, foreign } = await world('foreign');
    const { adSales } = await new TelegramChannelWorkbookDataService(
      prisma,
      {
        getActiveAudienceEstimate: () => Promise.resolve(null),
        getChannelFinancialSummary: () => Promise.resolve(null),
      } as never,
      {
        findInviteLinksWithRequestedCountFallback: () => Promise.resolve([]),
      } as never,
    ).load(
      own.workspaceId,
      (await db.telegramChannel.findUniqueOrThrow({
        where: { id: own.telegramChannelId },
      })) as never,
    );
    expect(adSales[0].placements).toHaveLength(1);
    expectNothingForeign(adSales, foreign);
  });

  it('refuses an edit that sends the linked foreign post again', async () => {
    const { foreign, patch, stored } = await world('foreign');
    const before = await stored();
    await expect(
      patch({ managedPostId: foreign.managedPost.id, expectedViews: 7 }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      patch({ telegramPostId: foreign.telegramPost.id, expectedViews: 7 }),
    ).rejects.toThrow(NotFoundException);
    expect(await stored()).toEqual(before);
  });

  it('answers an edit, a cancellation and a detach without foreign ids', async () => {
    const { foreign, sale, placement, base, patch } = await world('foreign');
    expectNothingForeign(await patch({ expectedViews: 7 }), foreign);
    expectNothingForeign(
      await cancelPlacement(base, userId, sale.id, placement.id),
      foreign,
    );
    expectNothingForeign(
      await detachManagedPost(base, userId, sale.id, placement.id),
      foreign,
    );
  });

  it('answers an edit with the own post', async () => {
    const { own, patch } = await world();
    const links = {
      managedPostId: own.managedPost.id,
      telegramPostId: own.telegramPost.id,
    };
    expect(await patch(links)).toMatchObject(links);
  });

  it('shows a foreign post in no calendar entry', async () => {
    const { own, foreign, placement } = await world('foreign');
    const calendar = await readDashboardCalendar(
      prisma,
      own.workspaceId,
      { [own.telegramChannelId]: [] },
      {
        from: '2026-12-03T00:00:00.000Z',
        to: '2026-12-04T00:00:00.000Z',
      } as never,
      { sales: true, promotions: true },
    );
    expect(calendar.placements).toMatchObject([
      { id: placement.id, hasPost: false },
    ]);
    expectNothingForeign(calendar, foreign);
  });

  it('counts a post as organic when only a foreign ad points at it', async () => {
    const { foreign } = await world('foreign');
    const organic: string[] = [];
    const remember = async ({
      args,
      query,
    }: {
      args: unknown;
      query: (args: never) => Promise<unknown>;
    }) => {
      const rows = (await query(args as never)) as Array<{ id: string }>;
      organic.push(...rows.map((row) => row.id));
      return rows as never;
    };
    const watched = db.$extends({
      query: {
        telegramManagedPost: { findMany: remember },
        telegramPost: { findMany: remember },
      },
    });
    await new TelegramAdSalesAvailabilityReader(
      watched as never,
      {
        sourcesForChannels: () =>
          Promise.resolve(new Map([[foreign.telegramChannelId, {}]])),
        previewFromSource: () => ({}),
      } as never,
      () => Promise.resolve(),
      {} as never,
    ).read(
      foreign.workspaceId,
      {
        from: '2026-03-01T00:00:00.000Z',
        to: '2026-03-02T00:00:00.000Z',
      } as never,
      [foreign.telegramChannelId],
    );
    expect(organic).toEqual(
      expect.arrayContaining([foreign.managedPost.id, foreign.telegramPost.id]),
    );
  });

  it('opens a sale with its own post as before', async () => {
    const { own, sale, patch, details } = await world();
    await patch({
      managedPostId: own.managedPost.id,
      telegramPostId: own.telegramPost.id,
    });
    const shown = {
      managedPostId: own.managedPost.id,
      telegramPostId: own.telegramPost.id,
      managedPost: { telegramMessageUrls: ['https://t.me/OWN/777001'] },
    };
    const [item] = await listed(own.workspaceId);
    expect(item.placements[0]).toMatchObject(shown);
    expect(
      (await details(own.workspaceId, sale.id)).placements[0],
    ).toMatchObject(shown);
  });

  it('creates a post of its own in place of a foreign one', async () => {
    const { own, sale, placement, base, stored } = await world('foreign');
    await createManagedPostFromPlacement(
      {
        ...base,
        telegramPostGroupsService: {
          ensureAdvertiseSystemGroup: () => Promise.resolve({ id: 'group' }),
        } as never,
        telegramManagedPostCommandService: {
          createManagedPost: (
            _user: string,
            _channel: string,
            _dto: unknown,
            { onCreated }: { onCreated: (tx: unknown, id: string) => unknown },
          ) => db.$transaction(async (tx) => onCreated(tx, own.managedPost.id)),
        } as never,
      },
      userId,
      sale.id,
      placement.id,
      {},
    );
    expect((await stored()).managedPostId).toBe(own.managedPost.id);
  });

  it('takes no unrelated post when a sale without its post is synchronized', async () => {
    const { sale, base, stored } = await world('foreign');
    await reconcileSale(
      {
        ...base,
        getSale: () => Promise.resolve({}) as never,
        reconcilePlacementMetrics: () => Promise.resolve({}) as never,
        telegramManagedPostRemoteSyncService: {
          syncManagedPosts: () => Promise.resolve(),
        } as never,
      },
      userId,
      sale.id,
    );
    expect(await stored()).toMatchObject({
      status: 'SCHEDULED',
      publishedAt: null,
      plannedDeleteAt: null,
    });
  });

  it('counts, publishes and deletes nothing by a foreign post', async () => {
    const { own, foreign, sale, placement, base, stored } =
      await world('foreign');

    expect(
      await reconcileTelegramAdPlacementMetrics(
        prisma,
        own.workspaceId,
        placement.id,
      ),
    ).toMatchObject({ actualViewsFinal: null, actualReactionsFinal: null });

    await expect(
      reconcileAdPlacement(
        prisma,
        await loadAdPublicationPlacement(
          prisma,
          own.workspaceId,
          sale.id,
          placement.id,
        ),
      ),
    ).rejects.toThrow('Managed post must have a confirmed');

    const publish = jest.fn();
    await expect(
      publishAdPlacement(
        prisma,
        await loadAdPublicationPlacement(
          prisma,
          own.workspaceId,
          sale.id,
          placement.id,
        ),
        publish,
      ),
    ).rejects.toThrow('Managed post is required');
    expect(publish).not.toHaveBeenCalled();

    const deleteMessages = jest.fn();
    await expect(
      deletePublishedPlacement(
        {
          ...base,
          deletePlacementMessagesWithMtproto: deleteMessages,
          reconcilePlacementMetrics: () => Promise.resolve({}) as never,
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
        own.workspaceId,
        placement.id,
      ),
    ).rejects.toThrow('no published telegram messages');
    expect(deleteMessages).not.toHaveBeenCalled();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: foreign.managedPost.id },
      }),
    ).toEqual(foreign.managedPost);
    expect(await stored()).toMatchObject({
      status: 'SCHEDULED',
      publishedAt: null,
    });
  });

  it('deletes its own message and never the numbers of a foreign post', async () => {
    const { own, foreign, placement, base } = await world('foreign');
    await db.telegramManagedPost.update({
      where: { id: foreign.managedPost.id },
      data: { telegramMessageIds: ['888002'] },
    });
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { status: 'PUBLISHED', telegramPostId: own.telegramPost.id },
    });
    const deleteMessages = jest.fn();
    await deletePublishedPlacement(
      {
        ...base,
        deletePlacementMessagesWithMtproto: deleteMessages,
        reconcilePlacementMetrics: () => Promise.resolve({}) as never,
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
      own.workspaceId,
      placement.id,
    );
    expect(deleteMessages).toHaveBeenCalledWith(
      own.workspaceId,
      expect.objectContaining({ id: own.telegramChannelId }),
      'source',
      ['777001'],
    );
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: foreign.managedPost.id },
        })
      ).telegramRemoteStatus,
    ).toBe('PUBLISHED');
  });

  it('does not take the time on top from a foreign post', async () => {
    const { own, placement } = await world('foreign');
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { topDurationMinutesSnapshot: 60 },
    });
    const free = { scheduledAt: new Date(+foreignPublishedAt + 60_000) };
    const taken = { scheduledAt: new Date(+placement.scheduledAt + 60_000) };
    expect(await slotsOutsideAdTops(prisma, own, [free, taken])).toEqual([
      free,
    ]);
  });

  it('lets the owner detach a foreign post that is already published', async () => {
    const { sale, placement, base, stored } = await world('foreign');
    await detachManagedPost(base, userId, sale.id, placement.id);
    expect((await stored()).managedPostId).toBeNull();
  });

  it('drops the foreign link in the due pass, so the pass does not repeat', async () => {
    const { stored } = await world('foreign');
    const lifecycle = new TelegramAdPlacementLifecycleService(prisma);

    await lifecycle.reconcilePublishedPlacements();
    expect(await stored()).toMatchObject({
      status: 'SCHEDULED',
      publishedAt: null,
      plannedDeleteAt: null,
      managedPostId: null,
      telegramPostId: null,
    });
    expect(await lifecycle.reconcilePublishedPlacements()).toEqual({
      reconciled: 0,
    });
  });

  it('decides by the own post only after the foreign link is dropped', async () => {
    const { own, placement, stored } = await world('foreign');
    const { telegramPost } = own;
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { telegramPostId: telegramPost.id },
    });
    const lifecycle = new TelegramAdPlacementLifecycleService(prisma);
    await lifecycle.reconcilePublishedPlacements();
    expect(await stored()).toMatchObject({
      status: 'SCHEDULED',
      managedPostId: null,
      telegramPostId: telegramPost.id,
    });
    await lifecycle.reconcilePublishedPlacements();
    expect(await stored()).toMatchObject({
      status: 'PUBLISHED',
      telegramPostId: telegramPost.id,
    });
  });

  it('does not publish a cancelled placement because of a foreign post', async () => {
    const { own, placement, stored } = await world('foreign');
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { status: 'CANCELLED', managedPostId: own.managedPost.id },
    });
    const lifecycle = new TelegramAdPlacementLifecycleService(prisma);
    await lifecycle.reconcilePublishedPlacements();
    await lifecycle.reconcilePublishedPlacements();
    expect(await stored()).toMatchObject({
      status: 'CANCELLED',
      publishedAt: null,
      plannedDeleteAt: null,
      managedPostId: own.managedPost.id,
      telegramPostId: null,
    });
  });

  it('keeps an own post linked while the due pass was running', async () => {
    const { own, placement, stored } = await world('foreign');
    const links = {
      managedPostId: own.managedPost.id,
      telegramPostId: own.telegramPost.id,
    };
    const placements = db.telegramAdSalePlacement;
    await new TelegramAdPlacementLifecycleService({
      telegramAdSalePlacement: {
        findMany: async (args: never) => {
          const rows = await placements.findMany(args);
          await placements.update({ where: { id: placement.id }, data: links });
          return rows;
        },
        updateMany: (args: never) => placements.updateMany(args),
        update: (args: never) => placements.update(args),
      },
    } as never).reconcilePublishedPlacements();
    expect(await stored()).toMatchObject(links);
  });

  it('still publishes a placement by its own post in the due pass', async () => {
    const { own, patch, stored } = await world();
    await patch({ managedPostId: own.managedPost.id });
    await new TelegramAdPlacementLifecycleService(
      prisma,
    ).reconcilePublishedPlacements();
    expect(await stored()).toMatchObject({
      status: 'PUBLISHED',
      publishedAt: foreignPublishedAt,
      telegramPostId: own.telegramPost.id,
    });
  });
});
