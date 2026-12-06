import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
  type ExecutionContext,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type {
  CrossPromotionDirectOperation,
  CrossPromotionDirectOperationReceipt,
} from '@telegram-system/shared';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramInviteLinkRegistrationService } from '../../telegram/telegram-channels/telegram-invite-link-registration.service';
import { TelegramManagedPostCommandService } from '../../telegram/telegram-channels/telegram-managed-post-command.service';
import { TelegramManagedPostGroupPresentationService } from '../../telegram/telegram-channels/telegram-managed-post-group-presentation.service';
import { TelegramManagedPostMediaStorageService } from '../../telegram/telegram-channels/telegram-managed-post-media-storage.service';
import { TelegramManagedPostRevisionStore } from '../../telegram/telegram-channels/telegram-managed-post-revision.store';
import { requireNotActiveDirectManagedPosts } from '../../telegram/telegram-channels/telegram-managed-post-ownership';
import type { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { CrossPromotionDirectOperationsController } from './cross-promotion-direct-operations.controller';
import { CrossPromotionDirectOperationsService } from './cross-promotion-direct-operations.service';
import { CrossPromotionDirectStageRunner } from './cross-promotion-direct-stage-runner.service';
import { claimDirectStage } from './cross-promotion-direct-stage.store';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import type { CreateCrossPromotionPlanDto } from './dto';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;
type ScheduleManagedPost = TelegramChannelsService['scheduleManagedPost'];

integration('Direct VP operation admission in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let actorId: string;
  let teammateId: string;
  let channelId: string;
  let inviteLinkId: string;
  let foreignWorkspaceId: string;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error(
        'Direct VP admission tests require an isolated localhost DB',
      );
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });

  beforeEach(async () => {
    const workspaces = await Promise.all([
      db.workspace.create({ data: { name: 'Direct VP admission fixture' } }),
      db.workspace.create({ data: { name: 'Other Direct VP workspace' } }),
    ]);
    workspaceId = workspaces[0].id;
    foreignWorkspaceId = workspaces[1].id;
    const actors = await Promise.all(
      ['Publisher', 'Teammate'].map((name) =>
        db.user.create({
          data: {
            email: `${randomUUID()}@example.invalid`,
            name,
            passwordHash: 'unusable-test-fixture',
          },
        }),
      ),
    );
    actorId = actors[0].id;
    teammateId = actors[1].id;
    await db.workspaceMember.createMany({
      data: [actorId, teammateId].map((userId) => ({
        workspaceId,
        userId,
        role: 'admin',
      })),
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Fixture publisher', autoSyncEnabled: false },
    });
    channelId = channel.id;
    const account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Fixture account',
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
      },
    });
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        telegramUserAccountIntegrationId: account.id,
      },
    });
    const link = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        name: 'Fixture link',
        url: `https://example.invalid/${randomUUID()}`,
        joinedCount: 7,
      },
    });
    inviteLinkId = link.id;
  });

  afterEach(async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.workspace.deleteMany({
      where: { id: { in: [workspaceId, foreignWorkspaceId] } },
    });
    await db.user.deleteMany({ where: { id: { in: [actorId, teammateId] } } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  function workspace(client: PrismaClient, selectedWorkspace = workspaceId) {
    return new WorkspaceService(client as never, new RequestContextService(), {
      headers: { 'x-workspace-id': selectedWorkspace },
    } as never);
  }

  function service(client: PrismaClient, selectedWorkspace = workspaceId) {
    return new CrossPromotionPlansService(
      client as never,
      workspace(client, selectedWorkspace),
      {} as never,
      {} as never,
      {} as never,
    );
  }

  function dto(): CreateCrossPromotionPlanDto {
    const scheduledAt = '2031-02-12T10:00:00.123+01:00';
    const post = {
      title: 'Direct placement',
      text: 'Fixture creative',
      imageUrls: [],
      buttonRows: [],
    };
    return {
      kind: 'DIRECT_MUTUAL',
      title: `Fixture VP ${randomUUID()}`,
      publisherChannelIds: [channelId],
      partnerChannelIds: [],
      targets: [{ telegramChannelId: channelId, inviteLinkId }],
      publicationPost: {
        ...post,
        publisherPublications: [
          scheduledAt,
          '2031-02-12T14:00:00.456+03:00',
        ].map((time) => ({
          id: randomUUID(),
          post,
          placements: [{ telegramChannelId: channelId, scheduledAt: time }],
        })),
      },
      scheduledAt,
    };
  }

  it('restores a lost response from another client and preserves distinct exact times', async () => {
    const input = dto();
    const key = randomUUID();
    const admission = await Promise.all([
      service(db).admitDirectScheduling(actorId, key, input),
      service(second).admitDirectScheduling(actorId, key.toUpperCase(), input),
    ]);
    expect(admission[0]).toEqual(admission[1]);
    const operation = await db.crossPromotionDirectOperation.findUniqueOrThrow({
      where: { id: admission[0].id },
      include: { stages: { orderBy: { ordinal: 'asc' } } },
    });
    expect(operation).toMatchObject({
      workspaceId,
      actorUserId: actorId,
      clientCommandId: key,
      planId: admission[0].planId,
    });
    expect(operation.stages).toMatchObject([
      {
        ordinal: 0,
        publicationId: input.publicationPost.publisherPublications![0].id,
        telegramChannelId: channelId,
        bookedAt: new Date('2031-02-12T09:00:00.123Z'),
        phase: 'DRAFT',
        managedPostId: null,
      },
      {
        ordinal: 1,
        publicationId: input.publicationPost.publisherPublications![1].id,
        telegramChannelId: channelId,
        bookedAt: new Date('2031-02-12T11:00:00.456Z'),
        phase: 'DRAFT',
        managedPostId: null,
      },
    ]);
    expect(operation.stages.every(({ dueAt }) => dueAt instanceof Date)).toBe(
      true,
    );
    const equivalent = structuredClone(input);
    equivalent.scheduledAt = new Date(input.scheduledAt).toISOString();
    for (const publication of equivalent.publicationPost
      .publisherPublications!) {
      for (const placement of publication.placements) {
        placement.scheduledAt = new Date(placement.scheduledAt).toISOString();
      }
    }
    await expect(
      service(second).admitDirectScheduling(actorId, key, equivalent),
    ).resolves.toEqual(admission[0]);
    await expect(
      service(db).admitDirectScheduling(actorId, key, {
        ...input,
        title: 'Different request',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await db.crossPromotionPlan.count({ where: { workspaceId } })).toBe(
      1,
    );
    expect(
      await db.crossPromotionDirectOperation.count({ where: { workspaceId } }),
    ).toBe(1);
  });

  it('scopes receipts by actor and workspace and retains the original ID after deletion', async () => {
    const input = dto();
    const key = randomUUID();
    const accepted = await service(db).admitDirectScheduling(
      actorId,
      key,
      input,
    );
    await expect(
      service(second).admitDirectScheduling(teammateId, key, input),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service(second, foreignWorkspaceId).admitDirectScheduling(
        actorId,
        key,
        input,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await db.workspaceMember.create({
      data: { workspaceId: foreignWorkspaceId, userId: actorId, role: 'admin' },
    });
    await expect(
      service(second, foreignWorkspaceId).admitDirectScheduling(
        actorId,
        key,
        input,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await db.crossPromotionPlan.delete({ where: { id: accepted.planId } });
    await expect(
      service(second).admitDirectScheduling(actorId, key, input),
    ).resolves.toEqual(accepted);
    expect(await db.crossPromotionPlan.count({ where: { workspaceId } })).toBe(
      0,
    );
  });

  it('serves accepted commands and actor-scoped no-store history through Nest HTTP', async () => {
    const module = await Test.createTestingModule({
      controllers: [CrossPromotionDirectOperationsController],
      providers: [
        { provide: PrismaService, useValue: db },
        RequestContextService,
        WorkspaceService,
        CrossPromotionPlansService,
        CrossPromotionDirectOperationsService,
        { provide: CrossPromotionPlanReadService, useValue: {} },
        { provide: TelegramInviteLinkRegistrationService, useValue: {} },
        { provide: CrossPromotionPublicationPostResolverService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest<{
            headers: Record<string, string>;
            user?: { sub: string };
          }>();
          const actor = req.headers['x-test-actor'];
          if (actor !== actorId && actor !== teammateId) return false;
          req.user = { sub: actor };
          return true;
        },
      })
      .compile();
    const app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    try {
      await app.init();
      const api = request(app.getHttpServer() as Parameters<typeof request>[0]);
      const path = '/cross-promotion-plans/direct-operations';
      const clientCommandId = randomUUID();
      const input = { clientCommandId, plan: dto() };
      const first = await api
        .post(path)
        .set('x-workspace-id', workspaceId)
        .set('x-test-actor', actorId)
        .send(input)
        .expect(202);
      const replay = await api
        .post(path)
        .set('x-workspace-id', workspaceId)
        .set('x-test-actor', actorId)
        .send(input)
        .expect(202);
      const receipt = first.body as CrossPromotionDirectOperationReceipt;
      expect(replay.body).toEqual(receipt);
      const detailPath = `${path}/${receipt.id}`;
      await api
        .get(detailPath)
        .set('x-workspace-id', workspaceId)
        .set('x-test-actor', teammateId)
        .expect(404);
      const history = await api
        .get(path)
        .set('x-workspace-id', workspaceId)
        .set('x-test-actor', actorId)
        .expect('Cache-Control', 'private, no-store')
        .expect(200);
      expect(history.body).toMatchObject([
        {
          ...receipt,
          title: input.plan.title,
          status: 'PROCESSING',
          total: 2,
          scheduled: 0,
        },
      ]);
      const detail = await api
        .get(detailPath)
        .set('x-workspace-id', workspaceId)
        .set('x-test-actor', actorId)
        .expect(200);
      const operation = detail.body as CrossPromotionDirectOperation;
      expect(operation.stages).toMatchObject([
        { telegramChannelId: channelId, channelTitle: 'Fixture publisher' },
        { telegramChannelId: channelId, channelTitle: 'Fixture publisher' },
      ]);
      expect(operation.stages[0]).not.toHaveProperty('managedPostId');
      await expect(
        service(db).resumeSchedulingContext(actorId, receipt.planId),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        service(db).removalContext(actorId, receipt.planId),
      ).rejects.toBeInstanceOf(ConflictException);
    } finally {
      await app.close();
    }
  });

  it('rolls back plan creation and earlier tracking changes when one new slot is overdue', async () => {
    const input = dto();
    const earlier = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        createdByUserId: actorId,
        kind: input.kind,
        title: 'Earlier plan still tracking',
        status: 'ACTIVE',
        publisherChannelIds: [channelId],
        targets: input.targets.map((target) => ({ ...target })),
        publicationPost: input.publicationPost,
        scheduledAt: new Date('2024-01-01T10:00:00Z'),
      },
    });
    input.publicationPost.publisherPublications![1].placements[0].scheduledAt =
      '2024-01-02T10:00:00Z';
    const key = randomUUID();
    await expect(
      service(db).admitDirectScheduling(actorId, key, input),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      await db.crossPromotionPlan.findUniqueOrThrow({
        where: { id: earlier.id },
      }),
    ).toMatchObject({ status: 'ACTIVE', trackingEndsAt: null });
    expect(await db.crossPromotionPlan.count({ where: { workspaceId } })).toBe(
      1,
    );
    expect(
      await db.crossPromotionDirectOperation.count({ where: { workspaceId } }),
    ).toBe(0);
  });

  it('sets the earlier tracking boundary without closing an unfinished Direct plan', async () => {
    const first = await service(db).admitDirectScheduling(
      actorId,
      randomUUID(),
      dto(),
    );
    const input = dto();
    input.scheduledAt = '2031-02-13T10:00:00.123+01:00';
    for (const publication of input.publicationPost.publisherPublications!) {
      for (const placement of publication.placements) {
        placement.scheduledAt = input.scheduledAt;
      }
    }
    await service(second).admitDirectScheduling(actorId, randomUUID(), input);
    expect(
      await db.crossPromotionPlan.findUniqueOrThrow({
        where: { id: first.planId },
      }),
    ).toMatchObject({
      status: 'DRAFT',
      trackingEndsAt: new Date(input.scheduledAt),
    });
    expect(
      await db.crossPromotionDirectStage.count({
        where: { operationId: first.id, phase: 'DRAFT' },
      }),
    ).toBe(2);
  });

  it('uses the same concrete publication identity for legacy-shaped requests and stored slots', async () => {
    const input = dto();
    input.publicationPost.publisherPlacements =
      input.publicationPost.publisherPublications![0].placements;
    delete input.publicationPost.publisherPublications;
    const key = randomUUID();
    const accepted = await service(db).admitDirectScheduling(
      actorId,
      key,
      input,
    );
    const plan = await db.crossPromotionPlan.findUniqueOrThrow({
      where: { id: accepted.planId },
    });
    const stage = await db.crossPromotionDirectStage.findFirstOrThrow({
      where: { operationId: accepted.id },
    });
    expect(plan.publicationPost).toMatchObject({
      publisherPublications: [
        {
          id: stage.publicationId,
          placements: [
            { telegramChannelId: channelId, scheduledAt: input.scheduledAt },
          ],
        },
      ],
    });
    const withoutOffset = structuredClone(input);
    withoutOffset.publicationPost.publisherPlacements![0].scheduledAt =
      '2031-02-12T10:00:00.123';
    await expect(
      service(second).admitDirectScheduling(
        actorId,
        randomUUID(),
        withoutOffset,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    input.publicationPost.publisherPlacements[0].scheduledAt = new Date(
      input.scheduledAt,
    ).toISOString();
    await expect(
      service(second).admitDirectScheduling(actorId, key, input),
    ).resolves.toEqual(accepted);
  });

  function runner(client: PrismaClient, schedule: ScheduleManagedPost) {
    const managedPosts = new TelegramManagedPostCommandService(
      client as never,
      workspace(client),
      {} as never,
      {
        findOne: async () =>
          client.telegramChannel.findUniqueOrThrow({
            where: { id: channelId },
          }),
      } as never,
      new TelegramManagedPostGroupPresentationService(client as never),
      {} as never,
      {} as never,
      new TelegramManagedPostMediaStorageService({} as never),
      new TelegramManagedPostRevisionStore(client as never),
    );
    return new CrossPromotionDirectStageRunner(
      client as never,
      workspace(client),
      {
        createManagedPost: (
          ...args: Parameters<TelegramChannelsService['createManagedPost']>
        ) => managedPosts.createManagedPost(...args),
        scheduleManagedPost: schedule,
      } as never,
      {
        ensureMutualPromotionGroup: () => Promise.resolve({ id: null }),
      } as never,
    );
  }

  async function runNext(
    client: PrismaClient,
    worker: CrossPromotionDirectStageRunner,
  ) {
    const stage = await claimDirectStage(client, randomUUID(), 30_000);
    expect(stage).not.toBeNull();
    await worker.run(stage!);
  }

  it('resumes saved local schedules across workers without a duplicate draft or schedule', async () => {
    const accepted = await service(db).admitDirectScheduling(
      actorId,
      randomUUID(),
      dto(),
    );
    const local = jest.fn<
      ReturnType<ScheduleManagedPost>,
      Parameters<ScheduleManagedPost>
    >(async (_userId, _channelId, postId, input, _progress, hooks) => {
      await db.$transaction(async (tx) => {
        await hooks!.beforeLocalPersist!(tx);
        await tx.telegramManagedPost.update({
          where: { id: postId, workspaceId, telegramChannelId: channelId },
          data: {
            status: 'SCHEDULED',
            scheduleMode: 'LOCAL',
            sourceType: 'BOT',
            sourceId: 'fixture',
            scheduledAt: new Date(input.scheduledAt),
          },
        });
        await hooks!.afterSchedulePersisted!(tx);
      });
      throw new Error('Simulated lost return after the post was scheduled');
    });
    await runNext(db, runner(db, local));
    await runNext(second, runner(second, local));
    await runNext(second, runner(second, local));
    const remaining = await claimDirectStage(db, randomUUID(), 30_000);
    expect(remaining).toMatchObject({ phase: 'SCHEDULE', ordinal: 1 });
    // The old process exits after saving the schedule and before advancing its stage.
    await db.telegramManagedPost.update({
      where: { id: remaining!.managedPostId! },
      data: {
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        sourceType: 'BOT',
        sourceId: 'fixture',
        scheduledAt: remaining!.bookedAt,
      },
    });
    await db.crossPromotionDirectStage.update({
      where: { id: remaining!.id },
      data: { dueAt: new Date(0) },
    });
    await runNext(second, runner(second, local));
    expect(local).toHaveBeenCalledTimes(1);
    await expect(
      db.telegramManagedPost.count({ where: { workspaceId } }),
    ).resolves.toBe(2);
    await expect(
      db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).resolves.toBe(2);
    await expect(
      db.crossPromotionPlan.findUniqueOrThrow({
        where: { id: accepted.planId },
      }),
    ).resolves.toMatchObject({ status: 'SCHEDULED' });
    await expect(
      db.crossPromotionDirectStage.count({
        where: { operationId: accepted.id, phase: 'SCHEDULED' },
      }),
    ).resolves.toBe(2);
  });

  it('leaves a native acknowledgement gap at VERIFY while its sibling is scheduled', async () => {
    const accepted = await service(db).admitDirectScheduling(
      actorId,
      randomUUID(),
      dto(),
    );
    const schedules = jest.fn<
      ReturnType<ScheduleManagedPost>,
      Parameters<ScheduleManagedPost>
    >(async (_userId, _channelId, postId, input, _progress, hooks) => {
      if (schedules.mock.calls.length === 1) {
        await db.$transaction(async (tx) => {
          await hooks!.beforeNativeDispatch!(tx);
          await tx.telegramManagedPostScheduleAdmission.create({
            data: {
              workspaceId,
              postId,
              channelId,
              scheduledAt: new Date(input.scheduledAt),
              payloadHash: randomUUID(),
            },
          });
        });
        throw new Error('Simulated native acknowledgement gap');
      }
      await db.$transaction(async (tx) => {
        await hooks!.beforeLocalPersist!(tx);
        await tx.telegramManagedPost.update({
          where: { id: postId },
          data: {
            status: 'SCHEDULED',
            scheduleMode: 'LOCAL',
            sourceType: 'BOT',
            sourceId: 'fixture',
            scheduledAt: new Date(input.scheduledAt),
          },
        });
      });
      return {} as never;
    });
    const worker = runner(db, schedules);
    for (let step = 0; step < 4; step += 1) await runNext(db, worker);
    const stages = await db.crossPromotionDirectStage.findMany({
      where: { operationId: accepted.id },
      orderBy: { ordinal: 'asc' },
    });
    expect(stages).toMatchObject([
      {
        phase: 'VERIFY',
        dueAt: null,
        errorCode: 'SCHEDULE_RECONCILIATION_REQUIRED',
      },
      { phase: 'SCHEDULED', dueAt: null },
    ]);
    await expect(
      claimDirectStage(second, randomUUID(), 30_000),
    ).resolves.toBeNull();
    await expect(
      db.crossPromotionPlan.findUniqueOrThrow({
        where: { id: accepted.planId },
      }),
    ).resolves.toMatchObject({ status: 'DRAFT' });
    expect(schedules).toHaveBeenCalledTimes(2);
    const operations = new CrossPromotionDirectOperationsService(
      db as never,
      workspace(db),
    );
    await expect(operations.check(actorId, accepted.id)).resolves.toMatchObject(
      { status: 'VERIFY', scheduled: 1 },
    );
    await db.$transaction(async (tx) => {
      await tx.telegramManagedPostScheduleAdmission.delete({
        where: { postId: stages[0].managedPostId! },
      });
      await tx.telegramManagedPost.update({
        where: { id: stages[0].managedPostId! },
        data: {
          status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE',
          sourceType: 'MTPROTO',
          sourceId: 'fixture',
          telegramRemoteStatus: 'SCHEDULED',
          telegramScheduledMessageIds: ['123'],
          scheduledAt: stages[0].bookedAt,
        },
      });
    });
    await expect(operations.check(actorId, accepted.id)).resolves.toMatchObject(
      { status: 'SCHEDULED', scheduled: 2 },
    );
    await expect(
      db.crossPromotionPlan.findUniqueOrThrow({
        where: { id: accepted.planId },
      }),
    ).resolves.toMatchObject({ status: 'SCHEDULED' });
    expect(schedules).toHaveBeenCalledTimes(2);
  });

  it('keeps an unrelated verified publication out of the accepted schedule proof', async () => {
    const accepted = await service(db).admitDirectScheduling(
      actorId,
      randomUUID(),
      dto(),
    );
    const schedule = jest.fn<
      ReturnType<ScheduleManagedPost>,
      Parameters<ScheduleManagedPost>
    >();
    const worker = runner(db, schedule);
    await runNext(db, worker);
    const stage = await db.crossPromotionDirectStage.findFirstOrThrow({
      where: { operationId: accepted.id, phase: 'SCHEDULE' },
    });
    expect(stage.draftFingerprint).toMatch(/^[a-f0-9]{64}$/);
    await expect(
      requireNotActiveDirectManagedPosts(db as never, {
        workspaceId,
        channelId,
        postIds: [stage.managedPostId!],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await db.telegramManagedPost.update({
      where: { id: stage.managedPostId! },
      data: {
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: ['123'],
        publishedAt: new Date(stage.bookedAt.getTime() - 3_600_000),
        scheduledAt: null,
      },
    });
    await runNext(second, runner(second, schedule));
    expect(schedule).not.toHaveBeenCalled();
    await expect(
      db.crossPromotionDirectStage.findUniqueOrThrow({
        where: { id: stage.id },
      }),
    ).resolves.toMatchObject({ phase: 'VERIFY', scheduleAcceptedAt: null });
    const operations = new CrossPromotionDirectOperationsService(
      db as never,
      workspace(db),
    );
    const operation = await operations.check(actorId, accepted.id);
    expect(operation.scheduled).toBe(0);
    const stageDetail = operation.stages.find(
      ({ publicationId }) => publicationId === stage.publicationId,
    );
    expect(stageDetail).toMatchObject({
      phase: 'VERIFY',
      publishedAt: new Date(stage.bookedAt.getTime() - 3_600_000).toISOString(),
    });
  });
});
