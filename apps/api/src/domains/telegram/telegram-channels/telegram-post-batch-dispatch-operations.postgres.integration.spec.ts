import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  NotFoundException,
  ValidationPipe,
  type ExecutionContext,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { TelegramPostBatchDispatchReceipt } from '@telegram-system/shared';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramPostGroupStore } from './telegram-post-group.store';
import { TelegramPostBatchDispatchService } from './telegram-post-batch-dispatch.service';
import { TelegramPostBatchDispatchOperationsService } from './telegram-post-batch-dispatch-operations.service';
import { TelegramPostBatchDispatchOperationsController } from './telegram-post-batch-dispatch-operations.controller';
import type { TelegramPostBatchDispatchOperationDto } from './telegram-post-batch.dto';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Mass publication atomic command receipt on PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let foreignWorkspaceId: string;
  let actorId: string;
  let teammateId: string;
  let channelIds: string[];
  const readSources = jest.fn();

  jest.setTimeout(60_000);

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error(
        'Publication admission tests require an isolated localhost PostgreSQL database',
      );
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });

  beforeEach(async () => {
    readSources.mockReset();
    readSources.mockResolvedValue([
      {
        sourceId: 'fixture-source',
        sourceType: 'MTPROTO',
        permissions: { canPostMessages: true, canDeleteMessages: true },
      },
    ]);
    const [workspace, foreign, actor, teammate] = await Promise.all([
      db.workspace.create({ data: { name: 'Batch admission fixture' } }),
      db.workspace.create({
        data: { name: 'Other batch admission workspace' },
      }),
      db.user.create({
        data: {
          email: randomUUID() + '@example.invalid',
          name: 'Publisher',
          passwordHash: 'unusable-fixture',
        },
      }),
      db.user.create({
        data: {
          email: randomUUID() + '@example.invalid',
          name: 'Teammate',
          passwordHash: 'unusable-fixture',
        },
      }),
    ]);
    workspaceId = workspace.id;
    foreignWorkspaceId = foreign.id;
    actorId = actor.id;
    teammateId = teammate.id;
    await db.workspaceMember.createMany({
      data: [
        { workspaceId, userId: actorId, role: 'admin' },
        { workspaceId, userId: teammateId, role: 'admin' },
        { workspaceId: foreignWorkspaceId, userId: actorId, role: 'admin' },
      ],
    });
    channelIds = await addChannels(2);
  });

  afterEach(async () => {
    await db.telegramPostBatch.deleteMany({ where: { workspaceId } });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({
      where: { id: { in: [workspaceId, foreignWorkspaceId] } },
    });
    await db.user.deleteMany({ where: { id: { in: [actorId, teammateId] } } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  async function addChannels(count: number) {
    const ids = Array.from({ length: count }, () => randomUUID());
    await db.telegramChannel.createMany({
      data: ids.map((id) => ({
        id,
        workspaceId,
        title: 'Fixture ' + id,
        autoSyncEnabled: false,
      })),
    });
    return ids;
  }

  function dispatcher(client: PrismaClient) {
    return new TelegramPostBatchDispatchService(
      client as never,
      {} as never,
      new TelegramPostGroupStore(client as never, {} as never, {} as never),
      { sourcesForChannel: readSources } as never,
    );
  }

  function service(
    client: PrismaClient,
    selected = workspaceId,
    materializer = dispatcher(client),
  ) {
    const workspace = new WorkspaceService(
      client as never,
      new RequestContextService(),
      { headers: { 'x-workspace-id': selected } } as never,
    );
    return new TelegramPostBatchDispatchOperationsService(
      client as never,
      workspace,
      materializer,
    );
  }

  function payload(): TelegramPostBatchDispatchOperationDto {
    return {
      clientCommandId: randomUUID(),
      title: 'Fixture batch',
      channelIds,
      defaultDeleteAfterHours: 24,
      posts: [
        {
          title: 'Booked future placement',
          iconId: null,
          text: 'Fixture text',
          imageUrls: [],
          mediaItems: [],
          buttonRows: [],
          action: 'SCHEDULE',
          scheduledAt: '2031-01-15T12:30:10.123+03:00',
          deleteAfterHours: 24,
          longTextMode: 'IMAGES_THEN_TEXT',
          channelOverrides: [
            {
              telegramChannelId: channelIds[1],
              scheduledAt: '2031-01-15T14:31:11.456+01:00',
            },
          ],
        },
        {
          title: 'Immediate placement',
          iconId: null,
          text: 'Fixture text 2',
          imageUrls: [],
          mediaItems: [],
          buttonRows: [],
          action: 'PUBLISH_NOW',
          scheduledAt: null,
          deleteAfterHours: 24,
          longTextMode: 'IMAGES_THEN_TEXT',
          channelOverrides: [],
        },
      ],
    };
  }

  it('atomically accepts one identical concurrent command and preserves booked and immediate times', async () => {
    const input = payload();
    const equivalent = structuredClone(input);
    equivalent.clientCommandId = input.clientCommandId.toUpperCase();
    equivalent.posts[0].scheduledAt = new Date(
      input.posts[0].scheduledAt!,
    ).toISOString();
    equivalent.posts[0].channelOverrides[0].scheduledAt = new Date(
      input.posts[0].channelOverrides[0].scheduledAt!,
    ).toISOString();
    const [first, replay] = await Promise.all([
      service(db).admit(actorId, input),
      service(second).admit(actorId, equivalent),
    ]);
    expect(replay).toEqual(first);
    expect(first).toMatchObject({
      clientCommandId: input.clientCommandId,
      queuedDeliveries: 4,
    });
    expect(await db.telegramPostBatch.count({ where: { workspaceId } })).toBe(
      1,
    );
    expect(
      await db.telegramPostBatchDispatchReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(1);
    expect(
      await db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).toBe(4);
    const batch = await db.telegramPostBatch.findUniqueOrThrow({
      where: { id: first.batchId },
      include: { deliveries: { include: { managedPost: true } } },
    });
    expect(batch.status).toBe('ACTIVE');
    expect(batch.dispatchedAt?.toISOString()).toBe(first.acceptedAt);
    expect(
      batch.deliveries.map((delivery) => ({
        channelId: delivery.telegramChannelId,
        action: delivery.action,
        scheduledAt: delivery.scheduledAt.toISOString(),
        postScheduledAt: delivery.managedPost.scheduledAt?.toISOString(),
        nextAttempt: delivery.nextAttemptAt?.toISOString(),
      })),
    ).toEqual(
      expect.arrayContaining([
        {
          channelId: channelIds[0],
          action: 'SCHEDULE',
          scheduledAt: '2031-01-15T09:30:10.123Z',
          postScheduledAt: '2031-01-15T09:30:10.123Z',
          nextAttempt: '2031-01-15T09:30:10.123Z',
        },
        {
          channelId: channelIds[1],
          action: 'SCHEDULE',
          scheduledAt: '2031-01-15T13:31:11.456Z',
          postScheduledAt: '2031-01-15T13:31:11.456Z',
          nextAttempt: '2031-01-15T13:31:11.456Z',
        },
        ...channelIds.map((channelId) => ({
          channelId,
          action: 'PUBLISH_NOW',
          scheduledAt: first.acceptedAt,
          postScheduledAt: first.acceptedAt,
          nextAttempt: first.acceptedAt,
        })),
      ]),
    );
    // A committed receipt is authoritative even if external capability changes.
    readSources.mockRejectedValue(
      new Error('This source is currently unavailable'),
    );
    await expect(service(second).admit(actorId, input)).resolves.toEqual(first);
    await expect(
      service(db).admit(actorId, { ...input, title: 'Changed content' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await db.telegramPostBatch.count({ where: { workspaceId } })).toBe(
      1,
    );
  });

  it('isolates receipt history by actor and workspace and retains replay after batch removal', async () => {
    const input = payload();
    const first = await service(db).admit(actorId, input);
    await expect(service(db).history(actorId)).resolves.toEqual([first]);
    await expect(service(db).history(teammateId)).resolves.toEqual([]);
    await expect(
      service(db, foreignWorkspaceId).history(actorId),
    ).resolves.toEqual([]);
    await expect(
      service(db).detail(teammateId, first.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service(db, foreignWorkspaceId).detail(actorId, first.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service(db, foreignWorkspaceId).admit(actorId, input),
    ).rejects.toBeInstanceOf(NotFoundException);
    await db.telegramPostBatch.delete({ where: { id: first.batchId } });
    await expect(service(second).admit(actorId, input)).resolves.toEqual(first);
    await expect(service(second).detail(actorId, first.id)).resolves.toEqual(
      first,
    );
    expect(await db.telegramPostBatch.count({ where: { workspaceId } })).toBe(
      0,
    );
  });

  it('serializes overlapping channel allocations for distinct commands in a deterministic lock order', async () => {
    const first = payload();
    const other = structuredClone(first);
    other.clientCommandId = randomUUID();
    other.channelIds = [...first.channelIds].reverse();
    other.title = 'Another ' + first.title;
    other.posts = other.posts.map((post) => ({
      ...post,
      text: post.text + ' (other command)',
    }));
    const [accepted, acceptedOther] = await Promise.all([
      service(db).admit(actorId, first),
      service(second).admit(actorId, other),
    ]);
    expect(accepted.batchId).not.toBe(acceptedOther.batchId);
    const rows = await db.telegramManagedPost.findMany({
      where: { workspaceId },
      select: { telegramChannelId: true, groupId: true, groupPosition: true },
    });
    for (const channelId of channelIds) {
      const posts = rows.filter((row) => row.telegramChannelId === channelId);
      expect(new Set(posts.map(({ groupId }) => groupId)).size).toBe(1);
      expect(posts.map(({ groupPosition }) => groupPosition).sort()).toEqual([
        0, 1, 2, 3,
      ]);
    }
  });

  it('rolls back batch, managed posts, revisions, deliveries, and receipt if materialization fails after writing', async () => {
    const input = payload();
    const materializer = dispatcher(db);
    const delegate = dispatcher(db);
    jest
      .spyOn(materializer, 'materialize')
      .mockImplementationOnce(async (...args) => {
        await delegate.materialize(...args);
        throw new Error('Synthetic failure after materialization');
      });
    await expect(
      service(db, workspaceId, materializer).admit(actorId, input),
    ).rejects.toThrow('Synthetic failure');
    expect(await db.telegramPostBatch.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(
      await db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(
      await db.telegramPostBatchDelivery.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(
      await db.telegramPostBatchDispatchReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(0);
    await expect(service(second).admit(actorId, input)).resolves.toMatchObject({
      queuedDeliveries: 4,
    });
  });

  it('rejects invalid preflight, missing timezone and oversized inputs without any writes', async () => {
    const input = payload();
    const missingTimezone = structuredClone(input);
    missingTimezone.posts[0].scheduledAt = '2031-01-15T12:30:00';
    await expect(service(db).admit(actorId, missingTimezone)).rejects.toThrow(
      'timezone offset',
    );
    await expect(
      service(db).admit(actorId, {
        ...input,
        posts: Array.from({ length: 51 }, () => input.posts[1]),
      }),
    ).rejects.toThrow('at most 50');
    readSources.mockResolvedValue([]);
    await expect(service(db).admit(actorId, input)).rejects.toThrow();
    expect(await db.telegramPostBatch.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(
      await db.telegramPostBatchDispatchReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(0);
  });

  it('rejects a booking that elapsed while source capability was being checked, rather than changing its time', async () => {
    const input = payload();
    const expires = new Date(Date.now() + 350);
    input.posts[0].scheduledAt = expires.toISOString();
    input.posts[0].channelOverrides = [];
    // Both source reads are concurrent and remain read-only; the write
    // transaction rechecks the actual PostgreSQL admission time afterwards.
    readSources.mockImplementation(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 500));
      return [
        {
          sourceId: 'fixture-source',
          sourceType: 'MTPROTO',
          permissions: { canPostMessages: true, canDeleteMessages: true },
        },
      ];
    });
    await expect(service(db).admit(actorId, input)).rejects.toThrow(
      'times must be in the future',
    );
    expect(await db.telegramPostBatch.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(
      await db.telegramPostBatchDispatchReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(0);
  });

  it('locks and rechecks an active target after concurrent archiving before any acceptance', async () => {
    const input = payload();
    let enterPreflight!: () => void;
    let releasePreflight!: () => void;
    const preflightEntered = new Promise<void>((resolve) => {
      enterPreflight = resolve;
    });
    const preflightHeld = new Promise<void>((resolve) => {
      releasePreflight = resolve;
    });
    readSources.mockImplementation(async () => {
      enterPreflight();
      await preflightHeld;
      return [
        {
          sourceId: 'fixture-source',
          sourceType: 'MTPROTO',
          permissions: { canPostMessages: true, canDeleteMessages: true },
        },
      ];
    });
    const admission = service(db).admit(actorId, input);
    const outcome = admission.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    let archiveEntered!: () => void;
    let releaseArchive!: () => void;
    const archiveReady = new Promise<void>((resolve) => {
      archiveEntered = resolve;
    });
    const archiveHeld = new Promise<void>((resolve) => {
      releaseArchive = resolve;
    });
    await preflightEntered;
    const archive = second.$transaction(async (tx) => {
      await tx.telegramChannel.update({
        where: { id: channelIds[0] },
        data: { archivedAt: new Date() },
      });
      archiveEntered();
      await archiveHeld;
    });
    try {
      await archiveReady;
      releasePreflight();
      // The first process has observed an active channel in preflight, but
      // may not accept while the second owns the channel update lock.
      const early = await Promise.race([
        outcome.then(() => 'settled'),
        new Promise<'blocked'>((resolve) =>
          setTimeout(() => resolve('blocked'), 50),
        ),
      ]);
      expect(early).toBe('blocked');
    } finally {
      releasePreflight();
      releaseArchive();
      await archive;
    }
    await expect(admission).rejects.toBeInstanceOf(NotFoundException);
    expect(await db.telegramPostBatch.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(
      await db.telegramPostBatchDispatchReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(0);
  });

  it('rolls back even after materialization if the exact schedule elapsed before the receipt', async () => {
    const input = payload();
    const expires = new Date(Date.now() + 2_000);
    input.posts[0].scheduledAt = expires.toISOString();
    input.posts[0].channelOverrides = [];
    const materializer = dispatcher(db);
    const delegate = dispatcher(db);
    jest
      .spyOn(materializer, 'materialize')
      .mockImplementationOnce(async (...args) => {
        await delegate.materialize(...args);
        await new Promise<void>((resolve) =>
          setTimeout(resolve, Math.max(0, expires.getTime() - Date.now()) + 80),
        );
      });
    await expect(
      service(db, workspaceId, materializer).admit(actorId, input),
    ).rejects.toThrow('times must be in the future');
    expect(await db.telegramPostBatch.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(
      await db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(
      await db.telegramPostBatchDelivery.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(
      await db.telegramPostBatchDispatchReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(0);
  });

  it('rejects excessive expanded byte work even when all 100 × 50 row and individual post limits are valid', async () => {
    channelIds = [...channelIds, ...(await addChannels(98))];
    const input = payload();
    input.posts = Array.from({ length: 50 }, (_, position) => ({
      ...input.posts[1],
      title: 'Fixture oversized ' + position,
      text: 'x'.repeat(20_000),
    }));
    await expect(service(db).admit(actorId, input)).rejects.toThrow(
      'Split it into smaller batches',
    );
    expect(readSources).not.toHaveBeenCalled();
    expect(await db.telegramPostBatch.count({ where: { workspaceId } })).toBe(
      0,
    );
    expect(
      await db.telegramPostBatchDispatchReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(0);
  });

  it('atomically materializes the supported 100 × 50 boundary with one read per channel', async () => {
    channelIds = [...channelIds, ...(await addChannels(98))];
    const input = payload();
    input.posts = Array.from({ length: 50 }, (_, position) => ({
      ...input.posts[1],
      title: 'Fixture ' + position,
      text: 'Common publication content. '.repeat(60),
      channelOverrides: channelIds.map((telegramChannelId) => ({
        telegramChannelId,
        action: 'PUBLISH_NOW' as const,
      })),
    }));
    const accepted = await service(db).admit(actorId, input);
    expect(accepted.queuedDeliveries).toBe(5000);
    expect(readSources).toHaveBeenCalledTimes(100);
    expect(
      await db.telegramPostBatchDelivery.count({
        where: { workspaceId, batchId: accepted.batchId },
      }),
    ).toBe(5000);
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      5000,
    );
    expect(
      await db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).toBe(5000);
    expect(
      await db.telegramPostBatchDispatchReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(1);
    await expect(service(second).admit(actorId, input)).resolves.toEqual(
      accepted,
    );
    expect(readSources).toHaveBeenCalledTimes(100);
  });

  it('serves 202 and author-scoped no-store HTTP receipt history', async () => {
    const module = await Test.createTestingModule({
      controllers: [TelegramPostBatchDispatchOperationsController],
      providers: [
        {
          provide: TelegramPostBatchDispatchOperationsService,
          useValue: service(db),
        },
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
      const path = '/telegram-post-batches/dispatch-operations';
      const input = payload();
      const admission = await api
        .post(path)
        .set('x-test-actor', actorId)
        .send(input)
        .expect(202);
      expect(admission.headers['cache-control']).toContain('no-store');
      const accepted = admission.body as TelegramPostBatchDispatchReceipt;
      expect(
        await db.telegramPostBatchDispatchReceipt.count({
          where: { id: accepted.id },
        }),
      ).toBe(1);
      const history = await api
        .get(path)
        .set('x-test-actor', actorId)
        .expect(200);
      expect(history.body).toEqual([accepted]);
      await api
        .get(path + '/' + accepted.id)
        .set('x-test-actor', teammateId)
        .expect(404);
      await api
        .post(path)
        .set('x-test-actor', actorId)
        .send({ ...input, clientCommandId: 'not-a-uuid' })
        .expect(400);
    } finally {
      await app.close();
    }
  });
});
