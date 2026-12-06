import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  type TelegramAdSaleCheckoutStagePhase,
} from '@prisma/client';
import { TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID } from '@api/telegram/shared/imports/telegram-source-access.service';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { createTelegramChannelsTestHarness } from '../telegram-channels/__fixtures__/telegram-channels.test-harness';
import { TelegramManagedPostCommandService } from '../telegram-channels/telegram-managed-post-command.service';
import { TelegramManagedPostGroupPresentationService } from '../telegram-channels/telegram-managed-post-group-presentation.service';
import { TelegramManagedPostMediaStorageService } from '../telegram-channels/telegram-managed-post-media-storage.service';
import { TelegramManagedPostRevisionStore } from '../telegram-channels/telegram-managed-post-revision.store';
import { admitManagedPostSchedule } from '../telegram-channels/telegram-managed-post-schedule-admission';
import { TelegramPostGroupStore } from '../telegram-channels/telegram-post-group.store';
import { TelegramPostGroupsService } from '../telegram-channels/telegram-post-groups.service';
import {
  findCheckoutOperationForCommand,
  persistCheckoutOperation,
} from './telegram-ad-sales-checkout-operation-store';
import { TelegramAdSalesCheckoutOperationsService } from './telegram-ad-sales-checkout-operations.service';
import { TelegramAdSalesCheckoutWorker } from './telegram-ad-sales-checkout-worker.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

type CheckoutWorkerRequest = {
  headers: { 'x-workspace-id': string };
  user: { sub: string };
};

integration('Durable advertising checkout worker in PostgreSQL', () => {
  let db: PrismaClient;
  let restarted: PrismaClient;
  let workspaceId: string;
  let actorUserId: string;
  let channelId: string;
  let runEnvironment: string | undefined;
  const workers: TelegramAdSalesCheckoutWorker[] = [];
  const publishPost = jest.fn(() => {
    throw new Error('Checkout worker fixture cannot call Telegram');
  });
  const productionBot = {
    sourceId: TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
    sourceType: 'BOT',
    permissions: { canPostMessages: true },
  };
  const sourcesForChannel = jest.fn(() => Promise.resolve([productionBot]));

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error('Checkout worker tests require an isolated localhost DB');
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    restarted = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    runEnvironment = process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
    delete process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
  });

  beforeEach(async () => {
    publishPost.mockClear();
    sourcesForChannel.mockReset().mockResolvedValue([productionBot]);
    const workspace = await db.workspace.create({
      data: { name: 'Isolated checkout worker workspace' },
      select: { id: true },
    });
    workspaceId = workspace.id;
    const actor = await db.user.create({
      data: {
        name: 'Advertising checkout worker actor',
        email: `${randomUUID()}@example.invalid`,
        passwordHash: 'unusable-test-fixture',
      },
      select: { id: true },
    });
    actorUserId = actor.id;
    await db.workspaceMember.create({
      data: { workspaceId, userId: actorUserId, role: 'admin' },
    });
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Checkout worker destination',
        autoSyncEnabled: false,
      },
      select: { id: true },
    });
    channelId = channel.id;
  });

  afterEach(async () => {
    workers.splice(0).forEach((worker) => worker.onApplicationShutdown());
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: actorUserId } });
  });

  afterAll(async () => {
    if (runEnvironment !== undefined) {
      process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT = runEnvironment;
    }
    await Promise.all([db?.$disconnect(), restarted?.$disconnect()]);
  });

  function startWorker(client: PrismaClient) {
    let request: CheckoutWorkerRequest | undefined;
    const context = {
      registerRequestByContextId: jest.fn((incoming: CheckoutWorkerRequest) => {
        request = incoming;
      }),
      resolve: (target: unknown) => {
        if (target !== TelegramAdSalesService || !request) {
          throw new Error('Unexpected checkout worker request scope');
        }
        const workspace = new WorkspaceService(
          client as never,
          new RequestContextService(),
          request as never,
        );
        const channels = createTelegramChannelsTestHarness(
          client as never,
          workspace,
          {} as never,
          {} as never,
          { publishPost } as never,
          { sourcesForChannel } as never,
          {} as never,
        );
        channels['isProductionDeliveryRuntime'] = () => false;
        const presentation = new TelegramManagedPostGroupPresentationService(
          client as never,
        );
        const groups = new TelegramPostGroupsService(
          client as never,
          workspace,
          {} as never,
          {} as never,
          presentation,
          new TelegramPostGroupStore(
            client as never,
            {} as never,
            presentation,
          ),
        );
        const commands = new TelegramManagedPostCommandService(
          client as never,
          workspace,
          {} as never,
          {
            findOne: async (userId: string, id: string) => {
              const scope = await workspace.resolveWorkspaceIdForUser(userId);
              const channel = await client.telegramChannel.findFirst({
                where: { id, workspaceId: scope, isActive: true },
              });
              if (!channel) throw new NotFoundException('Channel unavailable');
              return channel;
            },
          } as never,
          presentation,
          {} as never,
          {} as never,
          new TelegramManagedPostMediaStorageService({} as never),
          new TelegramManagedPostRevisionStore(client as never),
        );
        return Promise.resolve(
          new TelegramAdSalesService(
            client as never,
            workspace,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            commands,
            groups,
            channels as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
          ),
        );
      },
    };
    const worker = new TelegramAdSalesCheckoutWorker(
      client as never,
      context as never,
    );
    // The test drives one real claim at a time to restart between checkpoints.
    jest.spyOn(worker, 'wake').mockImplementation(() => undefined);
    workers.push(worker);
    return { worker, context };
  }

  async function acceptCheckout(
    bookedAt = new Date((Math.floor(Date.now() / 1_000) + 600) * 1_000 + 123),
  ) {
    const title = `Synthetic checkout ad ${randomUUID()}`;
    const clientCommandId = randomUUID();
    const scope = { workspaceId, actorUserId, clientCommandId };
    return db.$transaction(
      async (tx) => {
        const sale = await tx.telegramAdSale.create({
          data: {
            workspaceId,
            createdByUserId: actorUserId,
            advertiserName: 'Isolated checkout buyer',
            settlementCurrency: 'PLN',
            status: 'CONFIRMED',
          },
          select: { id: true },
        });
        const placement = await tx.telegramAdSalePlacement.create({
          data: {
            workspaceId,
            telegramAdSaleId: sale.id,
            telegramChannelId: channelId,
            scheduledAt: bookedAt,
            timezone: 'Europe/Warsaw',
            pricingMode: 'MANUAL',
            expectedViews: 100,
            recommendedPrice: 100,
            minimumPrice: 100,
            agreedPrice: 100,
            currency: 'PLN',
            status: 'RESERVED',
          },
          select: { id: true },
        });
        const operation = await persistCheckoutOperation(tx, {
          ...scope,
          telegramAdSaleId: sale.id,
          requestFingerprint: randomBytes(32).toString('hex'),
          financeSkipped: false,
          stages: [
            {
              ordinal: 0,
              telegramAdSalePlacementId: placement.id,
              telegramChannelId: channelId,
              bookedAt,
              draft: { title, text: 'Synthetic advertising content' },
            },
          ],
        });
        return { operation, scope, sale, placement, bookedAt, title };
      },
      { isolationLevel: 'Serializable' },
    );
  }

  async function waitForPhase(
    operationId: string,
    phase: TelegramAdSaleCheckoutStagePhase,
  ) {
    let stage = await getStage(operationId);
    const deadline = Date.now() + 2_500;
    while (stage.phase !== phase && Date.now() < deadline) {
      await wait(10);
      stage = await getStage(operationId);
    }
    expect(stage.phase).toBe(phase);
    return stage;
  }

  function getStage(operationId: string) {
    return db.telegramAdSaleCheckoutStage.findUniqueOrThrow({
      where: { operationId_ordinal: { operationId, ordinal: 0 } },
    });
  }

  it('resumes a committed command with new workers and schedules exactly one post at the booked instant', async () => {
    const fixture = await acceptCheckout();
    const drafting = startWorker(db);
    await expect(drafting.worker.processNext()).resolves.toBe(true);
    const prepared = await waitForPhase(fixture.operation.id, 'SCHEDULE');
    expect(prepared).toMatchObject({ draft: null, attempts: 0 });
    await expect(
      db.telegramManagedPostRevision.count({
        where: { workspaceId, reason: 'created' },
      }),
    ).resolves.toBe(1);
    drafting.worker.onApplicationShutdown();

    const scheduling = startWorker(restarted);
    await expect(scheduling.worker.processNext()).resolves.toBe(true);
    const scheduled = await waitForPhase(fixture.operation.id, 'SCHEDULED');
    expect(scheduled).toMatchObject({
      draft: null,
      managedPostId: prepared.managedPostId,
      bookedAt: fixture.bookedAt,
      attempts: 1,
      dueAt: null,
      owner: null,
    });
    expect(drafting.context.registerRequestByContextId).toHaveBeenCalledWith(
      {
        headers: { 'x-workspace-id': workspaceId },
        user: { sub: actorUserId },
      },
      expect.any(Object),
    );
    await expect(
      db.telegramManagedPost.findMany({ where: { workspaceId } }),
    ).resolves.toMatchObject([
      {
        id: prepared.managedPostId,
        title: fixture.title,
        telegramChannelId: channelId,
        scheduledAt: fixture.bookedAt,
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
      },
    ]);
    await expect(
      db.telegramAdSalePlacement.findUnique({
        where: { id: fixture.placement.id },
      }),
    ).resolves.toMatchObject({
      status: 'SCHEDULED',
      managedPostId: prepared.managedPostId,
      scheduledAt: fixture.bookedAt,
      scheduledManagedAt: fixture.bookedAt,
    });
    await expect(
      findCheckoutOperationForCommand(restarted, fixture.scope),
    ).resolves.toMatchObject({
      id: fixture.operation.id,
      telegramAdSaleId: fixture.sale.id,
    });
    expect(sourcesForChannel).toHaveBeenCalled();
    sourcesForChannel.mockClear();
    await expect(startWorker(restarted).worker.processNext()).resolves.toBe(
      false,
    );
    await expect(
      db.telegramManagedPostRevision.findMany({
        where: { workspaceId },
        orderBy: { reason: 'asc' },
        select: { reason: true, telegramManagedPostId: true },
      }),
    ).resolves.toEqual(
      ['before_schedule', 'created'].map((reason) => ({
        reason,
        telegramManagedPostId: prepared.managedPostId,
      })),
    );
    expect(sourcesForChannel).not.toHaveBeenCalled();
    expect(publishPost).not.toHaveBeenCalled();
  });

  it('uses the production Bot for the original overdue booking when MTProto is also eligible', async () => {
    sourcesForChannel.mockResolvedValue([
      {
        sourceId: randomUUID(),
        sourceType: 'MTPROTO',
        permissions: { canPostMessages: true },
      },
      productionBot,
    ]);
    const bookedAt = new Date(
      (Math.floor(Date.now() / 1_000) - 60) * 1_000 + 123,
    );
    const fixture = await acceptCheckout(bookedAt);
    await db.telegramAdSaleCheckoutStage.updateMany({
      where: { operationId: fixture.operation.id },
      data: { dueAt: bookedAt },
    });

    await expect(startWorker(db).worker.processNext()).resolves.toBe(true);
    const draft = await waitForPhase(fixture.operation.id, 'SCHEDULE');
    await expect(startWorker(restarted).worker.processNext()).resolves.toBe(
      true,
    );
    const scheduled = await waitForPhase(fixture.operation.id, 'SCHEDULED');
    expect(scheduled).toMatchObject({
      managedPostId: draft.managedPostId,
      bookedAt,
      draft: null,
      errorCode: null,
      dueAt: null,
    });
    await expect(
      db.telegramManagedPost.findMany({ where: { workspaceId } }),
    ).resolves.toMatchObject([
      {
        id: draft.managedPostId,
        telegramChannelId: channelId,
        scheduledAt: bookedAt,
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        sourceType: 'BOT',
        sourceId: productionBot.sourceId,
      },
    ]);
    await expect(
      db.telegramAdSalePlacement.findUnique({
        where: { id: fixture.placement.id },
      }),
    ).resolves.toMatchObject({
      managedPostId: draft.managedPostId,
      scheduledAt: bookedAt,
      scheduledManagedAt: bookedAt,
      status: 'SCHEDULED',
    });
    await expect(
      db.telegramManagedPostScheduleAdmission.count({ where: { workspaceId } }),
    ).resolves.toBe(0);
    expect(publishPost).not.toHaveBeenCalled();
  });

  it('reconciles an admitted checkout from verified publication without another send', async () => {
    const fixture = await acceptCheckout();
    await expect(startWorker(db).worker.processNext()).resolves.toBe(true);
    const prepared = await waitForPhase(fixture.operation.id, 'SCHEDULE');
    if (!prepared.managedPostId) throw new Error('Draft stage did not attach');
    const post = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: prepared.managedPostId },
    });
    await db.$transaction((tx) =>
      admitManagedPostSchedule(tx, post, fixture.bookedAt),
    );
    await expect(startWorker(restarted).worker.processNext()).resolves.toBe(
      true,
    );
    const verification = await waitForPhase(fixture.operation.id, 'VERIFY');
    expect(verification).toMatchObject({
      managedPostId: post.id,
      errorCode: 'SCHEDULE_RECONCILIATION_REQUIRED',
      dueAt: null,
      owner: null,
    });
    await expect(
      db.telegramManagedPostScheduleAdmission.count({ where: { workspaceId } }),
    ).resolves.toBe(1);
    await expect(
      db.telegramAdSalePlacement.findUnique({
        where: { id: fixture.placement.id },
      }),
    ).resolves.toMatchObject({
      managedPostId: post.id,
      status: 'RESERVED',
      scheduledAt: fixture.bookedAt,
    });
    const workspace = new WorkspaceService(
      restarted as never,
      new RequestContextService(),
      { headers: { 'x-workspace-id': workspaceId } } as never,
    );
    const operationReader = new TelegramAdSalesCheckoutOperationsService(
      restarted as never,
      workspace,
    );
    const check = () =>
      operationReader.check(
        actorUserId,
        workspaceId,
        fixture.operation.id,
        fixture.sale.id,
      );
    await expect(check()).resolves.toMatchObject({
      status: 'CHECK_REQUIRED',
      stages: [
        {
          status: 'CHECK_REQUIRED',
          managedPostId: post.id,
          scheduledAt: fixture.bookedAt.toISOString(),
        },
      ],
    });
    await expect(
      operationReader.detail(randomUUID(), workspaceId, fixture.operation.id),
    ).rejects.toBeInstanceOf(NotFoundException);

    const publishedAt = new Date(fixture.bookedAt.getTime() + 1_234);
    await db.$transaction(async (tx) => {
      await tx.telegramManagedPost.update({
        where: { id: post.id },
        data: {
          status: 'PUBLISHED',
          telegramRemoteStatus: 'PUBLISHED',
          telegramIdVerificationStatus: 'VERIFIED',
          telegramMessageIds: [String(randomInt(1, 1_000_000))],
          scheduleMode: 'TELEGRAM_NATIVE',
          scheduledAt: fixture.bookedAt,
          publishedAt,
        },
      });
      await tx.telegramManagedPostScheduleAdmission.delete({
        where: { postId: post.id },
      });
    });
    await expect(check()).resolves.toMatchObject({
      status: 'SCHEDULED',
      stages: [
        {
          status: 'SCHEDULED',
          managedPostId: post.id,
          scheduledAt: fixture.bookedAt.toISOString(),
          publishedAt: publishedAt.toISOString(),
        },
      ],
    });
    await expect(getStage(fixture.operation.id)).resolves.toMatchObject({
      phase: 'SCHEDULED',
      bookedAt: fixture.bookedAt,
      managedPostId: post.id,
      errorCode: null,
      dueAt: null,
      owner: null,
    });
    await expect(
      db.telegramAdSalePlacement.findUnique({
        where: { id: fixture.placement.id },
      }),
    ).resolves.toMatchObject({
      status: 'PUBLISHED',
      managedPostId: post.id,
      scheduledAt: fixture.bookedAt,
      publishedAt,
    });
    await expect(startWorker(restarted).worker.processNext()).resolves.toBe(
      false,
    );
    expect(sourcesForChannel).not.toHaveBeenCalled();
    expect(publishPost).not.toHaveBeenCalled();
  });

  it('discards a draft after the accepted actor loses membership without altering the placement', async () => {
    const fixture = await acceptCheckout();
    await db.workspaceMember.delete({
      where: { workspaceId_userId: { workspaceId, userId: actorUserId } },
    });
    await expect(startWorker(restarted).worker.processNext()).resolves.toBe(
      true,
    );
    const rejected = await waitForPhase(fixture.operation.id, 'FAILED');
    expect(rejected).toMatchObject({
      draft: null,
      managedPostId: null,
      dueAt: null,
      owner: null,
    });
    await expect(
      db.telegramManagedPost.count({ where: { workspaceId } }),
    ).resolves.toBe(0);
    await expect(
      db.telegramAdSalePlacement.findUnique({
        where: { id: fixture.placement.id },
      }),
    ).resolves.toMatchObject({
      managedPostId: null,
      status: 'RESERVED',
      scheduledAt: fixture.bookedAt,
    });
    expect(sourcesForChannel).not.toHaveBeenCalled();
    expect(publishPost).not.toHaveBeenCalled();
  });
});
