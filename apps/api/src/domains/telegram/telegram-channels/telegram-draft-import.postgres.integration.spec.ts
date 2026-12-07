import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { TelegramUnifiedImportManifest } from '@telegram-system/shared';
import { TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID } from '@api/telegram/shared/imports/telegram-source-access.service';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { createManagedPostFromPlacement } from '../telegram-ad-sales/telegram-ad-sales-placement-editing';
import {
  publishPlacement,
  schedulePlacement,
  scheduleSale,
} from '../telegram-ad-sales/telegram-ad-sales-publication-lifecycle';
import { createTelegramChannelsTestHarness } from './__fixtures__/telegram-channels.test-harness';
import { TelegramDraftImportOperationsService } from './telegram-draft-import-operations.service';
import { TelegramDraftImportWorker } from './telegram-draft-import-worker.service';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import { TelegramPostGroupStore } from './telegram-post-group.store';
import { TelegramContentHypothesesService } from './telegram-content-hypotheses.service';
import { TelegramChannelSchemaCompatibilityService } from './telegram-channel-schema-compatibility.service';
import { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';
import { TelegramManagedPostHistoryService } from './telegram-managed-post-history.service';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import { TelegramManagedPostMediaStorageService } from './telegram-managed-post-media-storage.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { admitManagedPostSchedule } from './telegram-managed-post-schedule-admission';
import {
  TelegramUnifiedImportService,
  unifiedImportHash,
} from './telegram-unified-import.service';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Durable unified draft import in isolated PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let channelId: string;
  let actorId: string;
  let otherActorId: string;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error(
        'Draft import integration tests require an isolated localhost DB',
      );
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });

  async function createActor(label: string) {
    const user = await db.user.create({
      data: {
        name: label,
        email: `draft-import-${randomUUID()}@example.invalid`,
        passwordHash: 'unusable-test-fixture',
      },
    });
    await db.workspaceMember.create({
      data: { workspaceId, userId: user.id, role: 'admin' },
    });
    return user.id;
  }

  beforeEach(async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Isolated draft import fixture' },
    });
    workspaceId = workspace.id;
    actorId = await createActor('Draft import actor');
    otherActorId = await createActor('Another workspace member');
    const channel = await db.telegramChannel.create({
      data: {
        title: 'Draft import destination',
        workspaceId,
        autoSyncEnabled: false,
      },
    });
    channelId = channel.id;
  });

  afterEach(async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({
      where: { id: { in: [actorId, otherActorId] } },
    });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  function services(client: PrismaClient) {
    const workspace = new WorkspaceService(
      client as never,
      new RequestContextService(),
      {
        headers: { 'x-workspace-id': workspaceId },
      } as never,
    );
    const catalog = {
      findOne: async (_userId: string, id: string) => {
        const channel = await client.telegramChannel.findFirst({
          where: { id, workspaceId, isActive: true },
        });
        if (!channel)
          throw new NotFoundException('Draft destination is unavailable');
        return channel;
      },
    };
    const commands = new TelegramManagedPostCommandService(
      client as never,
      workspace,
      {} as never,
      catalog as never,
      new TelegramManagedPostGroupPresentationService(client as never),
      {} as never,
      {} as never,
      new TelegramManagedPostMediaStorageService({} as never),
      new TelegramManagedPostRevisionStore(client as never),
    );
    const unified = new TelegramUnifiedImportService(
      client as never,
      workspace,
      {} as never,
      commands,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const history = new TelegramManagedPostHistoryService(
      client as never, workspace, {} as never, { workspace: (userId: string) => workspace.resolveWorkspaceIdForUser(userId) } as never, {} as never,
      new TelegramManagedPostRevisionStore(client as never), {} as never,
      catalog as never, new TelegramManagedPostGroupPresentationService(client as never),
      {} as never, {} as never, new TelegramManagedPostMediaStorageService({} as never),
    );
    const compatibility = new TelegramChannelSchemaCompatibilityService(client as never);
    const presentation = new TelegramManagedPostGroupPresentationService(client as never);
    const groups = new TelegramPostGroupsService(client as never, workspace, { workspace: (userId: string) => workspace.resolveWorkspaceIdForUser(userId) } as never, compatibility, presentation, new TelegramPostGroupStore(client as never, compatibility, presentation));
    const hypotheses = new TelegramContentHypothesesService(client as never, workspace);
    const cancelScheduledManagedPost = jest.fn().mockRejectedValue(new Error('Unexpected remote cancellation'));
    const moves = new TelegramManagedPostMoveService(client as never, {} as never, { workspace: (userId: string) => workspace.resolveWorkspaceIdForUser(userId) } as never, {} as never, new TelegramManagedPostRevisionStore(client as never), groups, { cancelScheduledManagedPost } as never);
    const worker = new TelegramDraftImportWorker(
      client as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: (target: unknown) => {
          if (target === TelegramManagedPostCommandService)
            return Promise.resolve(commands);
          if (target === TelegramManagedPostHistoryService) return Promise.resolve(history);
          if (target === TelegramPostGroupsService) return Promise.resolve(groups);
          if (target === TelegramContentHypothesesService) return Promise.resolve(hypotheses);
          if (target === TelegramManagedPostMoveService) return Promise.resolve(moves);
          if (target === WorkspaceService) return Promise.resolve(workspace);
          throw new Error('Unexpected request-scoped provider in fixture');
        },
      } as never,
    );
    jest.spyOn(worker, 'wake').mockImplementation(() => undefined);
    const ops = new TelegramDraftImportOperationsService(
      client as never,
      unified,
      worker,
    );
    return { worker, ops, commands, groups, cancelScheduledManagedPost, workspaceService: workspace };
  }

  it('rolls back a competing advertising draft and its revision when attachment loses the placement', async () => {
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Synthetic advertiser',
        settlementCurrency: 'PLN',
      },
    });
    const position = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channelId,
        scheduledAt: new Date('2030-07-14T16:30:00Z'),
        timezone: 'Europe/Warsaw',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 100,
        minimumPrice: 100,
        agreedPrice: 100,
        currency: 'PLN',
      },
    });
    const member = await db.workspaceMember.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId, userId: actorId } },
      select: { id: true },
    });
    const group = await db.postGroup.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        createdByMemberId: member.id,
        title: 'Advertise',
        isSystem: true,
        systemKey: 'ADVERTISE',
      },
    });
    let arrivals = 0;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    const waitForCompetingRead = async () => {
      if (++arrivals === 2) release();
      await ready;
    };
    const attempt = (
      client: PrismaClient,
      title: string,
      afterRead = waitForCompetingRead,
    ) => {
      const { commands } = services(client);
      return createManagedPostFromPlacement(
        {
          workspace: () => Promise.resolve(workspaceId),
          getSaleDetails: async (scope: string, id: string) => {
            const snapshot = await client.telegramAdSale.findFirstOrThrow({
              where: { workspaceId: scope, id },
              include: { placements: true },
            });
            await afterRead();
            return snapshot;
          },
          telegramManagedPostCommandService: commands,
          telegramPostGroupsService: {
            ensureAdvertiseSystemGroup: () => Promise.resolve(group),
          },
        } as never,
        actorId,
        sale.id,
        position.id,
        { title, text: 'Synthetic ad draft' },
      );
    };
    await expect(
      attempt(db, 'Draft with stale removal policy', async () => {
        await second.telegramAdSalePlacement.update({
          where: { id: position.id },
          data: { isPermanentSnapshot: true, deleteAfterHoursSnapshot: null },
        });
      }),
    ).rejects.toThrow('The ad placement changed');
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      0,
    );
    const results = await Promise.allSettled([
      attempt(db, 'First advertising draft'),
      attempt(second, 'Competing advertising draft'),
    ]);
    const committed = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(committed).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    await expect(attempt(second, 'Late advertising draft')).rejects.toThrow(
      'This ad placement already has a managed post.',
    );
    const posts = await db.telegramManagedPost.findMany({
      where: { workspaceId },
    });
    expect(posts).toHaveLength(1);
    expect(
      await db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).toBe(1);
    expect(
      await db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: position.id },
      }),
    ).toMatchObject({
      managedPostId: posts[0].id,
      scheduledAt: position.scheduledAt,
    });
  });

  it.each(['LOCAL', 'TELEGRAM_NATIVE'] as const)(
    'recovers an exact accepted %s schedule on its reserved placement without resending',
    async (scheduleMode) => {
      const { commands } = services(db);
      const post = await commands.createManagedPost(actorId, channelId, {
        title: 'Synthetic scheduled post',
        text: 'Ad recovery fixture',
        buttonRows: [],
      });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'Synthetic scheduled buyer',
          settlementCurrency: 'PLN',
          status: 'CONFIRMED',
        },
      });
      const target = new Date('2030-07-14T16:30:00Z');
      const position = await db.telegramAdSalePlacement.create({
        data: {
          workspaceId,
          telegramAdSaleId: sale.id,
          telegramChannelId: channelId,
          managedPostId: post.id,
          scheduledAt: target,
          timezone: 'Europe/Warsaw',
          pricingMode: 'MANUAL',
          expectedViews: 100,
          recommendedPrice: 100,
          minimumPrice: 100,
          agreedPrice: 100,
          currency: 'PLN',
          status: 'RESERVED',
        },
      });
      const native = scheduleMode === 'TELEGRAM_NATIVE';
      await db.telegramManagedPost.update({
        where: { id: post.id },
        data: {
          scheduledAt: target,
          status: 'SCHEDULED',
          scheduleMode,
          sourceType: native ? 'MTPROTO' : 'BOT',
          sourceId: 'synthetic-publication-source',
          telegramRemoteStatus: native ? 'UNKNOWN' : 'NONE',
        },
      });
      const scheduleManagedPost = jest.fn();
      const inspect = () =>
        schedulePlacement(
          {
            workspace: () => Promise.resolve(workspaceId),
            prisma: db,
            getSaleDetails: () =>
              db.telegramAdSale.findUniqueOrThrow({
                where: { id: sale.id, workspaceId },
                include: { placements: { include: { managedPost: true } } },
              }),
            assertPlacementTransition: jest.fn(),
            appendPlacementFinancials: (row: unknown) => row,
            mapPlacement: (row: unknown) => row,
            telegramManagedPostPublicationService: { scheduleManagedPost },
          } as never,
          actorId,
          sale.id,
          position.id,
          {},
          { confirm: false },
        );

      if (native) {
        await expect(inspect()).rejects.toBeInstanceOf(ConflictException);
        expect(
          await db.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: position.id },
          }),
        ).toMatchObject({ status: 'RESERVED' });
        await db.telegramManagedPost.update({
          where: { id: post.id },
          data: {
            telegramScheduledMessageIds: ['84721'],
            telegramRemoteStatus: 'SCHEDULED',
            deliveryClaimOwner: 'native-cancel-acked:synthetic',
            deliveryClaimExpiresAt: new Date(Date.now() - 1_000),
          },
        });
        await expect(inspect()).rejects.toBeInstanceOf(ConflictException);
        await db.telegramManagedPost.update({
          where: { id: post.id },
          data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
        });
      }
      await second.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "TelegramAdSalePlacement"
          WHERE "id" = ${position.id} FOR UPDATE
        `;
        await expect(inspect()).rejects.toBeInstanceOf(ConflictException);
      });
      await expect(inspect()).resolves.toMatchObject({
        id: position.id,
        status: 'SCHEDULED',
        scheduledAt: target,
        scheduledManagedAt: target,
      });
      expect(scheduleManagedPost).not.toHaveBeenCalled();
      expect(
        await db.telegramAdSale.findUniqueOrThrow({ where: { id: sale.id } }),
      ).toMatchObject({
        status: 'IN_PROGRESS',
      });
    },
  );

  it('blocks another native request and immediate Ad Sales publication after a lost Telegram acknowledgement', async () => {
    const { commands } = services(db);
    const draft = await commands.createManagedPost(actorId, channelId, {
      title: 'Synthetic initial native schedule',
      text: 'Original native fixture',
      buttonRows: [],
    });
    const post = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: draft.id },
    });
    const target = new Date(Math.floor(Date.now() / 1_000) * 1_000 - 60_000);
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Synthetic buyer after deadline',
        settlementCurrency: 'PLN',
        status: 'CONFIRMED',
      },
    });
    const position = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channelId,
        managedPostId: post.id,
        scheduledAt: target,
        timezone: 'Europe/Warsaw',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 100,
        minimumPrice: 100,
        agreedPrice: 100,
        currency: 'PLN',
        status: 'RESERVED',
      },
    });
    const transport = jest
      .fn()
      .mockRejectedValue(new Error('Synthetic lost Telegram response'));
    const attempt = async (client: PrismaClient) => {
      await client.$transaction((tx) =>
        admitManagedPostSchedule(tx, post, target),
      );
      await transport();
    };

    await expect(attempt(db)).rejects.toThrow(
      'Synthetic lost Telegram response',
    );
    await expect(attempt(second)).rejects.toThrow(
      'An identical schedule request is in progress or needs reconciliation.',
    );
    const workspace = async () => workspaceId;
    const schedule = jest.fn();
    const operations = {
      workspace,
      prisma: second,
      botConfirmation: {
        sendScheduledOnce: jest.fn(),
        sendPublishedOnce: jest.fn(),
      },
      getSaleDetails: () =>
        second.telegramAdSale.findUniqueOrThrow({
          where: { id: sale.id, workspaceId },
          include: { placements: true },
        }),
      schedulePlacement: schedule,
      telegramManagedPostPublicationService: {
        publishManagedPostNow: transport,
      },
    };
    const publish = jest.fn(publishPlacement.bind(null, operations as never));
    await expect(
      scheduleSale(
        { ...operations, publishPlacement: publish } as never,
        actorId,
        sale.id,
        {},
      ),
    ).resolves.toMatchObject({
      results: [
        {
          placementId: position.id,
          success: false,
          error: expect.stringContaining('needs reconciliation'),
        },
      ],
    });
    expect(schedule).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(
      await db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: position.id },
      }),
    ).toMatchObject({
      status: 'RESERVED',
      scheduledAt: target,
      publishedAt: null,
    });
    expect(
      await db.telegramManagedPostScheduleAdmission.findMany({
        where: { workspaceId, channelId },
        select: { postId: true, scheduledAt: true },
      }),
    ).toEqual([{ postId: post.id, scheduledAt: target }]);
  });

  it('commits local ad scheduling with the placement and rolls back an outdated booking', async () => {
    const { commands, workspaceService } = services(db);
    const post = await commands.createManagedPost(actorId, channelId, {
      title: 'Local Ad Sales fixture',
      text: 'Locally scheduled advertising',
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Local schedule buyer',
        settlementCurrency: 'PLN',
        status: 'CONFIRMED',
      },
    });
    const target = new Date(Date.now() + 600_000);
    const placement = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channelId,
        managedPostId: post.id,
        scheduledAt: target,
        timezone: 'Europe/Warsaw',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 100,
        minimumPrice: 100,
        agreedPrice: 100,
        currency: 'PLN',
        status: 'RESERVED',
      },
    });
    const source = {
      sourceId: TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
      sourceType: 'BOT',
      permissions: { canPostMessages: true },
    };
    const sourcesForChannel = jest.fn().mockResolvedValue([source]);
    sourcesForChannel.mockImplementationOnce(async () => {
      await second.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: { updatedAt: new Date(placement.updatedAt.getTime() + 100) },
      });
      return [source];
    });
    const publishPost = jest.fn();
    const workspace = async () => workspaceId;
    const publication = createTelegramChannelsTestHarness(
      db as never,
      workspaceService,
      {} as never,
      {} as never,
      { publishPost } as never,
      { sourcesForChannel } as never,
      {} as never,
    );
    publication['isProductionDeliveryRuntime'] = jest
      .fn()
      .mockReturnValue(false);
    const schedule = (afterProjection?: () => Promise<unknown>) =>
      schedulePlacement(
        {
          workspace,
          prisma: db,
          getSaleDetails: () =>
            db.telegramAdSale.findUniqueOrThrow({
              where: { id: sale.id, workspaceId },
              include: { placements: { include: { managedPost: true } } },
            }),
          assertPlacementTransition: jest.fn(),
          appendPlacementFinancials: (row: unknown) => row,
          mapPlacement: (row: unknown) => row,
          telegramManagedPostPublicationService: {
            scheduleManagedPost: (
              ...args: Parameters<typeof publication.scheduleManagedPost>
            ) => {
              if (!afterProjection)
                return publication.scheduleManagedPost(...args);
              const [actor, channel, postId, dto, onProgress, checkpoint] =
                args;
              return publication.scheduleManagedPost(
                actor,
                channel,
                postId,
                dto,
                onProgress,
                {
                  ...checkpoint,
                  beforeLocalPersist: async (tx) => {
                    await checkpoint?.beforeLocalPersist?.(tx);
                    await afterProjection();
                  },
                },
              );
            },
          },
        } as never,
        actorId,
        sale.id,
        placement.id,
        {},
        { confirm: false },
      );

    await expect(schedule()).rejects.toThrow(
      'The placement changed before the schedule was accepted.',
    );
    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } }),
    ).resolves.toMatchObject({
      status: 'DRAFT',
      scheduledAt: null,
      lastError: null,
    });
    await expect(
      db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placement.id },
      }),
    ).resolves.toMatchObject({
      status: 'RESERVED',
      scheduledAt: target,
      scheduledManagedAt: null,
    });
    await expect(
      db.telegramManagedPostScheduleAdmission.findUnique({
        where: { postId: post.id },
      }),
    ).resolves.toBeNull();

    await second.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "TelegramAdSalePlacement"
        WHERE "id" = ${placement.id} FOR UPDATE
      `;
      await expect(schedule()).rejects.toBeInstanceOf(ConflictException);
    });
    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } }),
    ).resolves.toMatchObject({ status: 'DRAFT', lastError: null });

    const editPost = () =>
      second.telegramManagedPost.update({
        where: { id: post.id },
        data: { title: 'Revised while local schedule is being accepted' },
      });
    await expect(schedule(editPost)).rejects.toThrow(
      'The post changed during scheduling.',
    );
    await expect(
      db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placement.id },
      }),
    ).resolves.toMatchObject({
      status: 'RESERVED',
      scheduledAt: target,
      scheduledManagedAt: null,
    });
    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } }),
    ).resolves.toMatchObject({
      title: 'Revised while local schedule is being accepted',
      status: 'DRAFT',
      lastError: null,
    });

    const claimExpiresAt = new Date(Date.now() + 180_000);
    await second.telegramManagedPost.update({
      where: { id: post.id },
      data: {
        status: 'PUBLISHING',
        deliveryClaimOwner: 'local-fixture-claim',
        deliveryClaimExpiresAt: claimExpiresAt,
      },
    });
    await expect(schedule()).rejects.toThrow('The post is being delivered.');
    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } }),
    ).resolves.toMatchObject({
      status: 'PUBLISHING',
      deliveryClaimOwner: 'local-fixture-claim',
      deliveryClaimExpiresAt: claimExpiresAt,
      lastError: null,
    });
    await second.telegramManagedPost.update({
      where: { id: post.id },
      data: {
        status: 'DRAFT',
        deliveryClaimOwner: null,
        deliveryClaimExpiresAt: null,
      },
    });

    await expect(schedule()).resolves.toMatchObject({
      status: 'SCHEDULED',
      scheduledManagedAt: target,
    });
    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } }),
    ).resolves.toMatchObject({
      status: 'SCHEDULED',
      scheduleMode: 'LOCAL',
      scheduledAt: target,
    });
    expect(publishPost).not.toHaveBeenCalled();
  });

  it('checks the exact advertising booking in the native admission transaction before Telegram send', async () => {
    const { commands, workspaceService } = services(db);
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { telegramChatId: '-1009124' },
    });
    const post = await commands.createManagedPost(actorId, channelId, {
      title: 'Native Ad Sales fixture',
      text: 'Natively scheduled advertising',
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Native schedule buyer',
        settlementCurrency: 'PLN',
        status: 'CONFIRMED',
      },
    });
    const scheduledAt = new Date(Date.now() + 600_000);
    const placement = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channelId,
        managedPostId: post.id,
        scheduledAt,
        timezone: 'Europe/Warsaw',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 100,
        minimumPrice: 100,
        agreedPrice: 100,
        currency: 'PLN',
        status: 'RESERVED',
      },
    });
    const send = jest
      .fn<Promise<string[]>, [Date]>()
      .mockResolvedValue(['9124']);
    const publication = createTelegramChannelsTestHarness(
      db as never,
      workspaceService,
      {} as never,
      {} as never,
      {
        publishPost: async (params: {
          beforeSend: () => Promise<void>;
          scheduleAt: Date;
        }) => {
          await params.beforeSend();
          return send(params.scheduleAt);
        },
      } as never,
      {
        sourcesForChannel: () =>
          Promise.resolve([
            {
              sourceType: 'MTPROTO',
              sourceId: 'native-ad-fixture',
              permissions: { canPostMessages: true },
            },
          ]),
      } as never,
      {} as never,
    );
    publication['mtprotoChannelReference'] = jest
      .fn()
      .mockReturnValue({ telegramChatId: '-1009124' });
    publication['connectedAccount'] = jest.fn().mockResolvedValue({
      id: 'native-ad-fixture',
      telegramUserId: '9900124',
    });
    publication['accountCredentials'] = jest.fn().mockReturnValue({});
    const schedule = () =>
      schedulePlacement(
        {
          workspace: () => Promise.resolve(workspaceId),
          prisma: db,
          getSaleDetails: () =>
            db.telegramAdSale.findUniqueOrThrow({
              where: { id: sale.id, workspaceId },
              include: { placements: { include: { managedPost: true } } },
            }),
          assertPlacementTransition: jest.fn(),
          appendPlacementFinancials: (row: unknown) => row,
          mapPlacement: (row: unknown) => row,
          telegramManagedPostPublicationService: publication,
        } as never,
        actorId,
        sale.id,
        placement.id,
        {},
        { confirm: false },
      );

    await second.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "TelegramAdSalePlacement"
        WHERE "id" = ${placement.id} FOR UPDATE
      `;
      await expect(schedule()).rejects.toBeInstanceOf(ConflictException);
    });
    expect(send).not.toHaveBeenCalled();
    await expect(
      db.telegramManagedPostScheduleAdmission.findUnique({
        where: { postId: post.id },
      }),
    ).resolves.toBeNull();
    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } }),
    ).resolves.toMatchObject({ status: 'DRAFT', lastError: null });

    await second.telegramAdSale.update({
      where: { id: sale.id },
      data: { status: 'CANCELLED' },
    });
    await expect(schedule()).rejects.toBeInstanceOf(ConflictException);
    expect(send).not.toHaveBeenCalled();
    await second.telegramAdSale.update({
      where: { id: sale.id },
      data: { status: 'CONFIRMED' },
    });

    const localScheduledAt = new Date(scheduledAt.getTime() - 60_000);
    await second.telegramManagedPost.update({
      where: { id: post.id },
      data: {
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        scheduledAt: localScheduledAt,
        sourceType: 'BOT',
        sourceId: TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
      },
    });
    await expect(schedule()).rejects.toBeInstanceOf(ConflictException);
    const deliveryClaimExpiresAt = new Date(Date.now() + 180_000);
    await second.telegramManagedPost.update({
      where: { id: post.id },
      data: {
        status: 'PUBLISHING',
        deliveryClaimOwner: 'local-ad-fixture',
        deliveryClaimExpiresAt,
      },
    });
    await expect(schedule()).rejects.toBeInstanceOf(ConflictException);
    expect(send).not.toHaveBeenCalled();
    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } }),
    ).resolves.toMatchObject({
      status: 'PUBLISHING',
      scheduleMode: 'LOCAL',
      scheduledAt: localScheduledAt,
      deliveryClaimOwner: 'local-ad-fixture',
      deliveryClaimExpiresAt,
    });
    await second.telegramManagedPost.update({
      where: { id: post.id },
      data: {
        status: 'FAILED',
        scheduleMode: null,
        scheduledAt: null,
        deliveryClaimOwner: null,
        deliveryClaimExpiresAt: null,
      },
    });
    const operation = await db.telegramManagedPostSendOperation.create({
      data: {
        workspaceId,
        channelId,
        postId: post.id,
        sourceType: 'BOT',
        sourceId: TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
        ordinal: 0,
        payloadHash: 'synthetic-unknown-publication-effect',
        status: 'UNKNOWN',
      },
    });
    await expect(schedule()).rejects.toBeInstanceOf(ConflictException);
    expect(send).not.toHaveBeenCalled();
    await expect(
      db.telegramManagedPostSendOperation.findUniqueOrThrow({
        where: { id: operation.id },
      }),
    ).resolves.toMatchObject({ status: 'UNKNOWN' });
    await db.telegramManagedPostSendOperation.delete({
      where: { id: operation.id },
    });

    await expect(schedule()).resolves.toMatchObject({
      status: 'SCHEDULED',
      scheduledManagedAt: scheduledAt,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(scheduledAt);
    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } }),
    ).resolves.toMatchObject({
      status: 'SCHEDULED',
      scheduleMode: 'TELEGRAM_NATIVE',
      scheduledAt,
      telegramRemoteStatus: 'SCHEDULED',
      telegramScheduledMessageIds: ['9124'],
      nativeTelegramChatId: '-1009124',
      nativeTelegramUserId: '9900124',
    });
  });

  function request(count = 2) {
    const manifest: TelegramUnifiedImportManifest = {
      version: 1,
      posts: Array.from({ length: count }, (_, index) => ({
        ref: `draft-${index + 1}`,
        action: 'CREATE',
        title: `Fixture draft ${index + 1}`,
        text: 'Draft content',
      })),
    };
    return {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      manifestHash: unifiedImportHash(manifest),
      manifest,
    };
  }

  it('resumes related groups, hypotheses and drafts without duplicate entities', async () => {
    const first = services(db);
    const resumed = services(second);
    const manifest: TelegramUnifiedImportManifest = {
      version: 1,
      groups: [{ ref: 'group', action: 'CREATE', title: 'Imported group' }],
      hypotheses: [{ ref: 'hypothesis', action: 'CREATE', value: { name: 'Imported hypothesis' } }],
      posts: [{ ref: 'post', action: 'CREATE', title: 'Related draft', groupRef: 'group', hypothesisRefs: ['hypothesis'] }],
    };
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, manifestHash: unifiedImportHash(manifest), manifest };
    const accepted = await first.ops.admit(actorId, channelId, input);
    expect(accepted).toMatchObject({ status: 'PENDING', total: 3 });
    expect(await first.worker.processNext()).toBe(true);
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await first.worker.processNext()).toBe(false);
    const result = await resumed.ops.detail(actorId, channelId, accepted.id);
    const group = await db.postGroup.findFirstOrThrow({ where: { workspaceId, telegramChannelId: channelId, title: 'Imported group' } });
    const hypothesis = await db.telegramContentHypothesis.findFirstOrThrow({ where: { workspaceId, telegramChannelId: channelId } });
    const post = await db.telegramManagedPost.findFirstOrThrow({ where: { workspaceId, telegramChannelId: channelId } });
    expect(post.groupId).toBe(group.id);
    expect(await db.telegramManagedPostContentHypothesis.findMany({ where: { managedPostId: post.id } })).toMatchObject([{ hypothesisId: hypothesis.id }]);
    expect(result).toMatchObject({ status: 'SUCCESS', completed: 3, items: [
      { ref: 'group', status: 'GROUP_CREATED', entityId: group.id },
      { ref: 'hypothesis', status: 'HYPOTHESIS_CREATED', entityId: hypothesis.id },
      { ref: 'post', status: 'CREATED', postId: post.id },
    ] });
    expect(await resumed.ops.admit(actorId, channelId, input)).toEqual(result);
    expect(await db.postGroup.count({ where: { workspaceId, title: 'Imported group' } })).toBe(1);
    expect(await db.telegramContentHypothesis.count({ where: { workspaceId } })).toBe(1);
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(1);
  });

  it('does not commit a draft when a completed hypothesis disappears before attachment', async () => {
    const first = services(db);
    const resumed = services(second);
    const manifest: TelegramUnifiedImportManifest = {
      version: 1,
      hypotheses: [{ ref: 'hypothesis', action: 'CREATE', value: { name: 'Removed hypothesis' } }],
      posts: [{ ref: 'post', action: 'CREATE', title: 'Related draft', hypothesisRefs: ['hypothesis'] }],
    };
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, manifestHash: unifiedImportHash(manifest), manifest };
    const accepted = await first.ops.admit(actorId, channelId, input);
    expect(await first.worker.processNext()).toBe(true);
    await db.telegramContentHypothesis.deleteMany({ where: { workspaceId, telegramChannelId: channelId } });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await resumed.worker.processNext()).toBe(false);
    const result = await resumed.ops.detail(actorId, channelId, accepted.id);
    expect(result).toMatchObject({ status: 'PARTIAL', completed: 2, items: [
      { ref: 'hypothesis', status: 'HYPOTHESIS_CREATED' },
      { ref: 'post', status: 'FAILED' },
    ] });
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(0);
    expect(await resumed.ops.admit(actorId, channelId, input)).toEqual(result);
  });

  it('replaces existing hypothesis assignments under an exact membership snapshot', async () => {
    const first = services(db);
    const resumed = services(second);
    const post1 = await first.commands.createManagedPost(actorId, channelId, { title: 'First draft' });
    const post2 = await first.commands.createManagedPost(actorId, channelId, { title: 'Second draft' });
    const [existing, stale] = await Promise.all(['Existing', 'Concurrent'].map(name =>
      db.telegramContentHypothesis.create({ data: { workspaceId, telegramChannelId: channelId, name, posts: { create: { managedPostId: post1.id } } } })));
    const manifest: TelegramUnifiedImportManifest = {
      version: 1,
      hypotheses: [
        { ref: 'replace', action: 'UPDATE', id: existing.id, value: { name: existing.name, postIds: [post2.id] } },
        { ref: 'stale', action: 'UPDATE', id: stale.id, value: { name: stale.name, postIds: [] } },
      ],
    };
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, manifestHash: unifiedImportHash(manifest), manifest };
    const accepted = await first.ops.admit(actorId, channelId, input);
    await db.telegramManagedPostContentHypothesis.create({ data: { managedPostId: post2.id, hypothesisId: stale.id } });
    expect(await first.worker.processNext()).toBe(true);
    expect(await resumed.worker.processNext()).toBe(true);
    const result = await resumed.ops.detail(actorId, channelId, accepted.id);
    expect(result).toMatchObject({ status: 'PARTIAL', completed: 2, items: [
      { ref: 'replace', status: 'HYPOTHESIS_UPDATED', entityId: existing.id },
      { ref: 'stale', status: 'FAILED' },
    ] });
    expect(await db.telegramManagedPostContentHypothesis.findMany({ where: { hypothesisId: existing.id } })).toMatchObject([{ managedPostId: post2.id }]);
    expect(await db.telegramManagedPostContentHypothesis.count({ where: { hypothesisId: stale.id } })).toBe(2);
    expect(await resumed.ops.admit(actorId, channelId, input)).toEqual(result);
  });

  it('checkpoints mixed local draft replacement and refuses a draft scheduled after admission', async () => {
    const first = services(db);
    const resumed = services(second);
    const existing = await first.commands.createManagedPost(actorId, channelId, { title: 'Delete inline' });
    const root = await first.commands.createManagedPost(actorId, channelId, { title: 'Delete root' });
    const scheduled = await first.commands.createManagedPost(actorId, channelId, { title: 'Preserve scheduled' });
    const manifest: TelegramUnifiedImportManifest = {
      version: 1,
      posts: [
        { ref: 'replacement', action: 'CREATE', title: 'Replacement' },
        { ref: 'inline-delete', action: 'DELETE', id: existing.id },
      ],
      delete: { posts: [{ id: root.id }, { id: scheduled.id }] },
    };
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, manifestHash: unifiedImportHash(manifest), manifest };
    const accepted = await first.ops.admit(actorId, channelId, input);
    await db.telegramManagedPost.update({ where: { id: scheduled.id }, data: { status: 'SCHEDULED', scheduledAt: new Date(Date.now() + 60_000) } });
    expect(await first.worker.processNext()).toBe(true);
    for (let i = 0; i < 3; i++) expect(await resumed.worker.processNext()).toBe(true);
    const result = await resumed.ops.detail(actorId, channelId, accepted.id);
    expect(result).toMatchObject({ status: 'PARTIAL', completed: 4, items: [
      { ref: 'replacement', status: 'CREATED' },
      { ref: 'inline-delete', status: 'DELETED', postId: existing.id },
      { ref: `delete:post:${root.id}`, status: 'DELETED', postId: root.id },
      { ref: `delete:post:${scheduled.id}`, status: 'FAILED' },
    ] });
    expect(await db.telegramManagedPost.findUnique({ where: { id: existing.id } })).toBeNull();
    expect(await db.telegramManagedPost.findUnique({ where: { id: root.id } })).toBeNull();
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: scheduled.id } })).toMatchObject({ status: 'SCHEDULED' });
    expect(resumed.cancelScheduledManagedPost).not.toHaveBeenCalled();
    expect(await resumed.ops.admit(actorId, channelId, input)).toEqual(result);
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(2);
  });

  it('creates hypotheses with existing scoped post assignments and rejects missing posts', async () => {
    const first = services(db);
    const resumed = services(second);
    const existing = await first.commands.createManagedPost(actorId, channelId, { title: 'Existing draft' });
    const manifest: TelegramUnifiedImportManifest = {
      version: 1,
      hypotheses: [
        { ref: 'valid', action: 'CREATE', value: { name: 'Attached hypothesis', postIds: [existing.id] } },
        { ref: 'invalid', action: 'CREATE', value: { name: 'Invalid hypothesis', postIds: [randomUUID()] } },
      ],
    };
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, manifestHash: unifiedImportHash(manifest), manifest };
    const accepted = await first.ops.admit(actorId, channelId, input);
    expect(await first.worker.processNext()).toBe(true);
    expect(await resumed.worker.processNext()).toBe(true);
    const result = await resumed.ops.detail(actorId, channelId, accepted.id);
    const row = await db.telegramContentHypothesis.findFirstOrThrow({ where: { workspaceId, name: 'Attached hypothesis' } });
    expect(result).toMatchObject({ status: 'PARTIAL', completed: 2, items: [
      { ref: 'valid', status: 'HYPOTHESIS_CREATED', entityId: row.id },
      { ref: 'invalid', status: 'FAILED' },
    ] });
    expect(await db.telegramManagedPostContentHypothesis.findMany({ where: { managedPostId: existing.id } })).toMatchObject([{ hypothesisId: row.id }]);
    expect(await db.telegramContentHypothesis.count({ where: { workspaceId } })).toBe(1);
    expect(await resumed.ops.admit(actorId, channelId, input)).toEqual(result);
  });

  it('resumes hypothesis edits and archival with exact revisions and dependent drafts', async () => {
    const first = services(db);
    const resumed = services(second);
    const [existing, archived, stale] = await Promise.all(['Original', 'Archive this', 'Concurrent'].map(name =>
      db.telegramContentHypothesis.create({ data: { workspaceId, telegramChannelId: channelId, name, description: 'Original description' } })));
    const manifest: TelegramUnifiedImportManifest = {
      version: 1,
      hypotheses: [
        { ref: 'edit', action: 'UPDATE', id: existing.id, value: { name: 'Changed hypothesis' } },
        { ref: 'archive', action: 'ARCHIVE', id: archived.id },
        { ref: 'stale', action: 'UPDATE', id: stale.id, value: { name: 'Must not overwrite' } },
      ],
      posts: [{ ref: 'post', action: 'CREATE', title: 'Related draft', hypothesisRefs: ['edit'] }],
    };
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, manifestHash: unifiedImportHash(manifest), manifest };
    const accepted = await first.ops.admit(actorId, channelId, input);
    await db.telegramContentHypothesis.update({ where: { id: stale.id }, data: { name: 'Newer edit', updatedAt: new Date(Date.now() + 1000) } });
    expect(await first.worker.processNext()).toBe(true);
    for (let i = 0; i < 3; i++) expect(await resumed.worker.processNext()).toBe(true);
    const result = await resumed.ops.detail(actorId, channelId, accepted.id);
    expect(result).toMatchObject({ status: 'PARTIAL', completed: 4, items: [
      { ref: 'edit', status: 'HYPOTHESIS_UPDATED', entityId: existing.id },
      { ref: 'archive', status: 'HYPOTHESIS_UPDATED', entityId: archived.id },
      { ref: 'stale', status: 'FAILED' },
      { ref: 'post', status: 'CREATED' },
    ] });
    expect(await db.telegramContentHypothesis.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({ name: 'Changed hypothesis' });
    expect(await db.telegramContentHypothesis.findUniqueOrThrow({ where: { id: archived.id } })).toMatchObject({ name: 'Archive this', description: 'Original description', status: 'ARCHIVED' });
    expect(await db.telegramContentHypothesis.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({ name: 'Newer edit' });
    const post = await db.telegramManagedPost.findFirstOrThrow({ where: { workspaceId, telegramChannelId: channelId } });
    expect(await db.telegramManagedPostContentHypothesis.findMany({ where: { managedPostId: post.id } })).toMatchObject([{ hypothesisId: existing.id }]);
    expect(await resumed.ops.admit(actorId, channelId, input)).toEqual(result);
  });

  it('updates ordinary groups once and rejects stale or failed group dependencies', async () => {
    const first = services(db);
    const resumed = services(second);
    const existing = await first.groups.createPostGroup(actorId, { telegramChannelId: channelId, title: 'Original group' });
    const stale = await first.groups.createPostGroup(actorId, { telegramChannelId: channelId, title: 'Stale group' });
    const manifest: TelegramUnifiedImportManifest = {
      version: 1,
      groups: [
        { ref: 'existing', action: 'UPDATE', id: existing.id, title: 'Updated group' },
        { ref: 'stale', action: 'UPDATE', id: stale.id, title: 'Must not overwrite' },
      ],
      posts: [
        { ref: 'valid-post', action: 'CREATE', title: 'Related draft', groupRef: 'existing' },
        { ref: 'stale-post', action: 'CREATE', title: 'Invalid draft', groupRef: 'stale' },
      ],
    };
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, manifestHash: unifiedImportHash(manifest), manifest };
    const accepted = await first.ops.admit(actorId, channelId, input);
    await db.postGroup.update({ where: { id: stale.id }, data: { title: 'Newer edit', updatedAt: new Date(Date.now() + 1000) } });
    expect(await first.worker.processNext()).toBe(true);
    for (let i = 0; i < 3; i++) expect(await resumed.worker.processNext()).toBe(true);
    const result = await resumed.ops.detail(actorId, channelId, accepted.id);
    expect(result).toMatchObject({ status: 'PARTIAL', completed: 4, items: [
      { ref: 'existing', status: 'GROUP_UPDATED', entityId: existing.id },
      { ref: 'stale', status: 'FAILED' },
      { ref: 'valid-post', status: 'CREATED' },
      { ref: 'stale-post', status: 'FAILED' },
    ] });
    expect(await db.postGroup.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({ title: 'Updated group' });
    expect(await db.postGroup.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({ title: 'Newer edit' });
    const posts = await db.telegramManagedPost.findMany({ where: { workspaceId, telegramChannelId: channelId } });
    expect(posts).toMatchObject([{ title: 'Related draft', groupId: existing.id }]);
    expect(await resumed.ops.admit(actorId, channelId, input)).toEqual(result);
  });

  it('atomically updates and clears hypothesis links under the confirmed post revision', async () => {
    const first = services(db);
    const resumed = services(second);
    const existing = await first.commands.createManagedPost(actorId, channelId, { title: 'Existing draft' });
    const stale = await first.commands.createManagedPost(actorId, channelId, { title: 'Newer draft' });
    const cleared = await first.commands.createManagedPost(actorId, channelId, { title: 'Clear links' });
    const relinked = await first.commands.createManagedPost(actorId, channelId, { title: 'Concurrent link change' });
    const old = await db.telegramContentHypothesis.create({ data: { workspaceId, telegramChannelId: channelId, name: 'Previous hypothesis' } });
    await db.telegramManagedPostContentHypothesis.createMany({ data: [existing, stale, cleared, relinked].map(post => ({ managedPostId: post.id, hypothesisId: old.id })) });
    const manifest: TelegramUnifiedImportManifest = {
      version: 1,
      hypotheses: [{ ref: 'new', action: 'CREATE', value: { name: 'New hypothesis' } }],
      posts: [
        { ref: 'attach', action: 'UPDATE', id: existing.id, text: 'Updated', hypothesisRefs: ['new'] },
        { ref: 'stale', action: 'UPDATE', id: stale.id, text: 'Must not overwrite', hypothesisRefs: ['new'] },
        { ref: 'clear', action: 'UPDATE', id: cleared.id, hypothesisRefs: [] },
        { ref: 'changed-links', action: 'UPDATE', id: relinked.id, text: 'Must not overwrite links', hypothesisRefs: ['new'] },
      ],
    };
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, manifestHash: unifiedImportHash(manifest), manifest };
    const accepted = await first.ops.admit(actorId, channelId, input);
    await db.telegramManagedPost.update({ where: { id: stale.id }, data: { text: 'Newer edit', updatedAt: new Date(Date.now() + 1000) } });
    await db.telegramManagedPostContentHypothesis.deleteMany({ where: { managedPostId: relinked.id } });
    expect(await first.worker.processNext()).toBe(true);
    for (let i = 0; i < 4; i++) expect(await resumed.worker.processNext()).toBe(true);
    const result = await resumed.ops.detail(actorId, channelId, accepted.id);
    const hypothesis = await db.telegramContentHypothesis.findFirstOrThrow({ where: { workspaceId, name: 'New hypothesis' } });
    expect(result).toMatchObject({ status: 'PARTIAL', completed: 5, items: [
      { ref: 'new', status: 'HYPOTHESIS_CREATED', entityId: hypothesis.id },
      { ref: 'attach', status: 'UPDATED', postId: existing.id, hypothesesChanged: true },
      { ref: 'stale', status: 'FAILED' },
      { ref: 'clear', status: 'UPDATED', postId: cleared.id, hypothesesChanged: true },
      { ref: 'changed-links', status: 'FAILED' },
    ] });
    expect(await db.telegramManagedPostContentHypothesis.findMany({ where: { managedPostId: existing.id } })).toMatchObject([{ hypothesisId: hypothesis.id }]);
    expect(await db.telegramManagedPostContentHypothesis.findMany({ where: { managedPostId: stale.id } })).toMatchObject([{ hypothesisId: old.id }]);
    expect(await db.telegramManagedPostContentHypothesis.count({ where: { managedPostId: cleared.id } })).toBe(0);
    expect(await db.telegramManagedPostContentHypothesis.count({ where: { managedPostId: relinked.id } })).toBe(0);
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: relinked.id } })).not.toMatchObject({ text: 'Must not overwrite links' });
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({ text: 'Newer edit' });
    expect(await resumed.ops.admit(actorId, channelId, input)).toEqual(result);
  });

  it('resumes mixed draft creation and revision-guarded updates on another worker', async () => {
    const first = services(db);
    const resumed = services(second);
    const existing = await first.commands.createManagedPost(actorId, channelId, { title: 'Original draft', text: 'Before' });
    const changed = await first.commands.createManagedPost(actorId, channelId, { title: 'Concurrent edit', text: 'Before' });
    const manifest: TelegramUnifiedImportManifest = { version: 1, posts: [
      { ref: 'create', action: 'CREATE', title: 'New draft', text: 'Created' },
      { ref: 'update', action: 'UPDATE', id: existing.id, title: 'Updated draft', text: 'After' },
      { ref: 'stale', action: 'UPDATE', id: changed.id, text: 'Must not replace later edit' },
    ] };
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, manifestHash: unifiedImportHash(manifest), manifest };
    const accepted = await first.ops.admit(actorId, channelId, input);
    await db.telegramManagedPost.update({ where: { id: changed.id }, data: { text: 'Newer editor change', updatedAt: new Date(Date.now()+1000) } });
    expect(await first.worker.processNext()).toBe(true);
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await resumed.worker.processNext()).toBe(false);
    const result = await resumed.ops.detail(actorId, channelId, accepted.id);
    expect(result).toMatchObject({ status: 'PARTIAL', completed: 3, items: [
      { ref: 'create', status: 'CREATED' }, { ref: 'update', status: 'UPDATED', postId: existing.id }, { ref: 'stale', status: 'FAILED' },
    ] });
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({ text: 'After' });
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: changed.id } })).toMatchObject({ text: 'Newer editor change' });
    expect(await resumed.ops.admit(actorId, channelId, input)).toEqual(result);
    expect(await db.telegramManagedPost.count({ where: { workspaceId, telegramChannelId: channelId } })).toBe(3);
  });

  it('deduplicates concurrent admission and restores progress in a fresh worker', async () => {
    const first = services(db);
    const resumed = services(second);
    const input = request();
    const [operation, replay] = await Promise.all([
      first.ops.admit(actorId, channelId, input),
      resumed.ops.admit(actorId, channelId, input),
    ]);
    expect(operation).toMatchObject({
      status: 'PENDING',
      completed: 0,
      total: 2,
    });
    expect(replay.id).toBe(operation.id);
    await expect(
      first.ops.admit(actorId, channelId, {
        ...request(1),
        clientCommandId: input.clientCommandId,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      first.ops.detail(otherActorId, channelId, operation.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await first.ops.list(otherActorId, channelId)).toEqual([]);

    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    const create = first.commands.createManagedPost.bind(first.commands);
    jest
      .spyOn(first.commands, 'createManagedPost')
      .mockImplementationOnce(async (...params) => {
        entered();
        await paused;
        return create(...params);
      });
    const processing = first.worker.processNext();
    try {
      await Promise.race([
        started,
        processing.then(() => {
          throw new Error('Draft fixture did not start');
        }),
      ]);
      expect(await resumed.worker.processNext()).toBe(false);
    } finally {
      release();
      await processing;
    }
    expect(
      await resumed.ops.detail(actorId, channelId, operation.id),
    ).toMatchObject({ completed: 1, total: 2 });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await first.worker.processNext()).toBe(false);

    const completed = await resumed.ops.detail(
      actorId,
      channelId,
      operation.id,
    );
    expect(completed).toMatchObject({
      status: 'SUCCESS',
      completed: 2,
      total: 2,
    });
    const posts = await db.telegramManagedPost.findMany({
      where: { workspaceId },
      orderBy: { title: 'asc' },
    });
    expect(posts.map(({ title, status }) => ({ title, status }))).toEqual([
      { title: 'Fixture draft 1', status: 'DRAFT' },
      { title: 'Fixture draft 2', status: 'DRAFT' },
    ]);
    expect(
      completed.items.map((row) => row.status === 'CREATED' && row.postId),
    ).toEqual(posts.map((row) => row.id));
    expect(
      await db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).toBe(2);
  });

  it('rolls back both draft and revision if the lease expired before the checkpoint', async () => {
    const first = services(db);
    const resumed = services(second);
    const operation = await first.ops.admit(actorId, channelId, request(1));
    const create = first.commands.createManagedPost.bind(first.commands);
    jest
      .spyOn(first.commands, 'createManagedPost')
      .mockImplementationOnce((user, channel, dto, options) =>
        create(user, channel, dto, {
          ...options,
          onCreated: async (tx, id) => {
            await second.telegramDraftImportOperation.update({
              where: { id: operation.id },
              data: { dueAt: new Date(Date.now() - 60_000) },
            });
            await options?.onCreated?.(tx, id);
          },
        }),
      );

    await first.worker.processNext();
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(
      await db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(
      await first.ops.detail(actorId, channelId, operation.id),
    ).toMatchObject({ completed: 0 });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(
      await first.ops.detail(actorId, channelId, operation.id),
    ).toMatchObject({ status: 'SUCCESS', completed: 1 });
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      1,
    );
  });

  it('cancels the remaining work while keeping already committed drafts', async () => {
    const { worker, ops } = services(db);
    const operation = await ops.admit(actorId, channelId, request());
    expect(await worker.processNext()).toBe(true);
    await expect(
      ops.cancel(otherActorId, channelId, operation.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await ops.cancel(actorId, channelId, operation.id)).toMatchObject({
      status: 'CANCELLED',
      completed: 1,
    });
    expect(await worker.processNext()).toBe(false);
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      1,
    );
  });

  it('retains the successful draft when a later item is definitively rejected', async () => {
    const { worker, ops, commands } = services(db);
    const operation = await ops.admit(actorId, channelId, request());
    expect(await worker.processNext()).toBe(true);
    jest
      .spyOn(commands, 'createManagedPost')
      .mockRejectedValueOnce(new BadRequestException('Draft was rejected'));
    expect(await worker.processNext()).toBe(true);
    expect(await ops.detail(actorId, channelId, operation.id)).toMatchObject({
      status: 'PARTIAL',
      completed: 2,
      items: [
        { ref: 'draft-1', status: 'CREATED' },
        { ref: 'draft-2', status: 'FAILED' },
      ],
    });
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      1,
    );
  });

  it('rejects an expired command with no retained receipt before creating work', async () => {
    const { worker, ops } = services(db);
    const expired = Date.now() - 25 * 60 * 60 * 1_000;
    await expect(
      ops.admit(actorId, channelId, {
        ...request(1),
        clientCommandId: `${expired}:${randomUUID()}`,
      }),
    ).rejects.toMatchObject({
      response: { code: 'TELEGRAM_DRAFT_IMPORT_COMMAND_EXPIRED' },
    });
    expect(await worker.processNext()).toBe(false);
    expect(
      await db.telegramDraftImportOperation.count({ where: { workspaceId } }),
    ).toBe(0);
  });

  it('rolls back draft writes when the channel is archived before the checkpoint', async () => {
    const { worker, ops, commands } = services(db);
    const admission = request(1);
    const operation = await ops.admit(actorId, channelId, admission);
    const create = commands.createManagedPost.bind(commands);
    jest
      .spyOn(commands, 'createManagedPost')
      .mockImplementationOnce((user, channel, dto, options) =>
        create(user, channel, dto, {
          ...options,
          onCreated: async (tx, id) => {
            await second.telegramChannel.update({
              where: { id: channelId },
              data: { archivedAt: new Date() },
            });
            await options?.onCreated?.(tx, id);
          },
        }),
      );

    expect(await worker.processNext()).toBe(true);
    expect(
      await db.telegramDraftImportOperation.findUnique({
        where: { id: operation.id },
      }),
    ).toMatchObject({
      status: 'FAILED',
      cursor: 1,
    });
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(
      await db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(await ops.detail(actorId, channelId, operation.id)).toMatchObject({
      status: 'FAILED',
    });
    expect(await ops.admit(actorId, channelId, admission)).toMatchObject({
      id: operation.id,
      status: 'FAILED',
    });
    await expect(
      ops.admit(actorId, channelId, request(1)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
