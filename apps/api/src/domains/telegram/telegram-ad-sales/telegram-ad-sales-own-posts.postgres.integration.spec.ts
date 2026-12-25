import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { slotsOutsideAdTops } from '../telegram-channels/telegram-ad-tops';
import { TelegramAdPlacementLifecycleService } from './telegram-ad-placement-lifecycle.service';
import { reconcileTelegramAdPlacementMetrics } from './telegram-ad-placement-metrics';
import { TelegramAdSaleBotNotificationService } from './telegram-ad-sale-bot-notification.service';
import { deletePublishedPlacement } from './telegram-ad-sales-placement-deletion';
import {
  detachManagedPost,
  updatePlacement,
} from './telegram-ad-sales-placement-editing';
import { TelegramAdSalesSaleReadService } from './telegram-ad-sales-sale-read.service';
import {
  appendPlacementFinancials,
  getSaleDetails,
  includeSaleRelations,
  mapPlacement,
} from './telegram-ad-sales-sale-projections';
import {
  loadAdPublicationPlacement,
  reconcileAdPlacement,
} from './telegram-ad-single-placement-publication';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const FOREIGN_VIEWS = 987654;
const foreignPublishedAt = new Date('2026-03-01T09:41:07.000Z');

/** A sale must neither link nor show, count or change a post of another workspace. */
integration('Ad sale and a post of another workspace (PostgreSQL)', () => {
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
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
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

  async function tenant(label: string, viewsCount: number) {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: `${label} workspace`, primaryCurrency: 'UAH' },
    });
    workspaceIds.push(workspaceId);
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId },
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
    const foreign = await tenant('FOREIGN', FOREIGN_VIEWS);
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
    };
    const patch = (dto: Parameters<typeof updatePlacement>[4]) =>
      updatePlacement(
        {
          ...base,
          ensurePlacementBelongsToSale: () =>
            db.telegramAdSalePlacement.findFirstOrThrow({
              where: { id: placement.id },
              include: {
                managedPost: {
                  select: {
                    workspaceId: true,
                    status: true,
                    scheduledAt: true,
                  },
                },
              },
            }) as never,
          assertPlacementTransition: () => undefined,
          invalidateAvailabilityCache: () => undefined,
          notificationProjector: undefined,
          telegramManagedPostPublicationService: {} as never,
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

  const expectNothingForeign = (value: unknown) => {
    const text = JSON.stringify(value);
    expect(text).not.toContain('FOREIGN');
    expect(text).not.toContain(String(FOREIGN_VIEWS));
    expect(text).not.toContain('777001');
    expect(text).not.toContain(foreignPublishedAt.toISOString());
  };

  it('refuses to link a foreign post and links an own one', async () => {
    const { own, foreign, patch, stored } = await world();

    await expect(
      patch({ managedPostId: foreign.managedPost.id }),
    ).rejects.toThrow('Managed post not found');
    await expect(
      patch({ telegramPostId: foreign.telegramPost.id }),
    ).rejects.toThrow('Telegram post not found');
    expect(await stored()).toMatchObject({
      managedPostId: null,
      telegramPostId: null,
    });

    await patch({
      managedPostId: own.managedPost.id,
      telegramPostId: own.telegramPost.id,
    });
    expect(await stored()).toMatchObject({
      managedPostId: own.managedPost.id,
      telegramPostId: own.telegramPost.id,
    });
  });

  it('shows nothing of a foreign post that is already linked', async () => {
    const { own, sale, details } = await world('foreign');
    const { workspaceId } = own;

    const list = new TelegramAdSalesSaleReadService(
      prisma,
      {} as never,
      {} as never,
      {
        require: () => Promise.resolve({ workspaceId, memberId: 'member' }),
        can: () => Promise.resolve(true),
      } as never,
    );
    const { items } = await list.listSales(userId, {});
    expect(items).toHaveLength(1);
    expectNothingForeign(items);

    const detail = await details(workspaceId, sale.id);
    expect(detail.placements).toHaveLength(1);
    expectNothingForeign(detail);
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
    );

    const message = await new TelegramAdSaleBotNotificationService(
      prisma,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      {} as never,
    ).preview(userId, sale.id);
    expect(message.state).toBe('scheduled');
    expectNothingForeign(message);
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
