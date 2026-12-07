import { randomInt, randomUUID } from 'node:crypto';
import { PrismaClient, type TelegramManagedPost } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramRescheduleBatchService } from './telegram-reschedule-batch.service';
import { TelegramRescheduleBatchWorker } from './telegram-reschedule-batch-worker.service';
import { TelegramManagedPostReschedulerService } from './telegram-managed-post-rescheduler.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
type QueueMessage = {
  id: string;
  text: string;
  date: string;
  hasMedia: boolean;
};

integration('Durable channel reschedule batch on PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let actorId: string;
  let peerId: string;
  let memberId: string;
  let channelId: string;
  let sourceId: string;
  let chatId: string;
  let service: TelegramRescheduleBatchService;
  let worker: TelegramRescheduleBatchWorker;
  let restartedWorker: TelegramRescheduleBatchWorker;
  let queue: QueueMessage[];
  let failId: string | undefined;
  let dispatches: string[];
  let queueReads: number;

  beforeAll(async () => {
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Local test database required');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), second.$connect()]);
  });
  beforeEach(async () => {
    const key = randomUUID();
    actorId = (
      await db.user.create({
        data: {
          email: `${key}-actor@example.invalid`,
          name: key,
          passwordHash: 'fixture',
        },
      })
    ).id;
    peerId = (
      await db.user.create({
        data: {
          email: `${key}-peer@example.invalid`,
          name: key,
          passwordHash: 'fixture',
        },
      })
    ).id;
    workspaceId = (await db.workspace.create({ data: { name: key } })).id;
    memberId = (
      await db.workspaceMember.create({
        data: { workspaceId, userId: actorId, role: 'owner' },
      })
    ).id;
    await db.workspaceMember.create({
      data: { workspaceId, userId: peerId, role: 'owner' },
    });
    chatId = String(randomInt(100000, 999999));
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: key,
          telegramChatId: chatId,
          assignedMemberId: memberId,
          autoSyncEnabled: false,
        },
      })
    ).id;
    sourceId = (
      await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          telegramUserId: '12345',
          label: key,
          apiId: 'fixture',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
          status: 'connected',
        },
      })
    ).id;
    queue = [];
    failId = undefined;
    dispatches = [];
    queueReads = 0;
    worker = makeWorker(db);
    restartedWorker = makeWorker(second);
    service = new TelegramRescheduleBatchService(
      db as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      { wake: jest.fn() } as never,
    );
  });
  afterEach(async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.workspace.delete({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: { in: [actorId, peerId] } } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  function makeWorker(client: PrismaClient) {
    const transport = {
      getScheduledHistory: () => {
        queueReads++;
        return Promise.resolve(queue.map((item) => ({ ...item })));
      },
      getManagedPostMessages: () =>
        Promise.resolve({ recentPublished: [], recentPublishedComplete: true }),
      publishPost: async (
        params: Parameters<TelegramMtprotoClient['publishPost']>[0],
      ) => {
        const old = params.replacement!.messageIds[0];
        const original = queue.find((item) => item.id === old)!;
        params.replacement!.validate([original] as never);
        await params.beforeSend?.();
        await params.replacement!.beforeChange();
        dispatches.push(old);
        queue = queue.filter((item) => item.id !== old);
        await params.replacement!.afterCancel?.();
        if (old === failId)
          throw new Error('Controlled uncertain remote result');
        await params.beforeEachSend?.();
        const id = String(+old + 10000);
        queue.push({ ...original, id });
        return [id];
      },
    };
    const sources = {
      sourcesForChannel: () =>
        Promise.resolve([
          {
            sourceId,
            sourceType: 'MTPROTO',
            permissions: { canPostMessages: true, canDeleteMessages: true },
          },
        ]),
    };
    const access = {
      mtprotoChannelReference: () => ({ telegramChatId: chatId }),
      connectedAccount: () =>
        client.telegramUserAccountIntegration.findUniqueOrThrow({
          where: { id: sourceId },
        }),
      accountCredentials: () => ({ session: 'controlled-test-session' }),
    };
    const support = {
      workspace: () => Promise.resolve(workspaceId),
      invalidateTelegramChannelReadCache: jest.fn(),
    };
    const identity = {
      resolveInternalLinks: ({ text }: { text: string }) =>
        Promise.resolve(text),
      normalizedPlainText: (text: string) => text,
    };
    const presentation = new TelegramManagedPostPresentationService(
      identity as never,
    );
    const revisions = new TelegramManagedPostRevisionStore(client as never);
    const recovery = new TelegramManagedPostNativeRecoveryStore(
      client as never,
    );
    const publisher = new TelegramManagedPostPublisherService(
      client as never,
      new TelegramManagedPostSendJournalService(client as never),
      transport as never,
      sources as never,
      {} as never,
      access as never,
      presentation,
      revisions,
      {} as never,
      {
        persistMediaUrls: (mediaItems: unknown[], imageUrls: string[]) => ({
          mediaItems,
          imageUrls,
        }),
      } as never,
      {} as never,
      recovery,
    );
    const publication = new TelegramManagedPostPublicationService(
      client as never,
      transport as never,
      sources as never,
      {} as never,
      access as never,
      support as never,
      presentation,
      revisions,
      {} as never,
      {} as never,
      publisher,
    );
    const rescheduler = new TelegramManagedPostReschedulerService(
      client as never,
      transport as never,
      support as never,
      access as never,
      revisions,
      {} as never,
      publication,
      identity as never,
    );
    return new TelegramRescheduleBatchWorker(
      client as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: () => Promise.resolve(rescheduler),
      } as never,
    );
  }
  async function createPost(
    mode: 'LOCAL' | 'TELEGRAM_NATIVE',
    index: number,
  ): Promise<TelegramManagedPost> {
    const messageId = String(index + 101);
    const scheduledAt = new Date(
      Math.floor((Date.now() + 3_600_000 + index * 1000) / 1000) * 1000,
    );
    const text = `fixture-${randomUUID()}`;
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: memberId,
        title: text,
        text,
        status: 'SCHEDULED',
        scheduleMode: mode,
        scheduledAt,
        sourceId: mode === 'LOCAL' ? 'fixture-bot' : sourceId,
        sourceType: mode === 'LOCAL' ? 'BOT' : 'MTPROTO',
        telegramRemoteStatus: mode === 'LOCAL' ? 'NONE' : 'SCHEDULED',
        telegramScheduledMessageIds: mode === 'LOCAL' ? [] : [messageId],
        nativeTelegramChatId: mode === 'LOCAL' ? null : chatId,
        nativeTelegramUserId: mode === 'LOCAL' ? null : '12345',
      },
    });
    if (mode === 'TELEGRAM_NATIVE')
      queue.push({
        id: messageId,
        text,
        date: scheduledAt.toISOString(),
        hasMedia: false,
      });
    return post;
  }
  const command = () => `${Date.now()}:${randomUUID()}`;
  const admit = (id = command()) => service.admit(actorId, channelId, id);
  const detail = (id: string) => service.detail(actorId, channelId, id);

  it('freezes all selected posts, replays one receipt, shares one original sender queue and isolates remote uncertainty', async () => {
    const native = await createPost('TELEGRAM_NATIVE', 1);
    const uncertain = await createPost('TELEGRAM_NATIVE', 2);
    const local = await createPost('LOCAL', 3);
    const stale = await createPost('LOCAL', 4);
    const id = command();
    const duplicateService = new TelegramRescheduleBatchService(
      second as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      { wake: jest.fn() } as never,
    );
    const [accepted, replay] = await Promise.all([
      admit(id),
      duplicateService.admit(actorId, channelId, id),
    ]);
    expect(accepted.id).toBe(replay.id);
    expect(accepted.total).toBe(4);
    await expect(admit()).rejects.toMatchObject({ status: 409 });
    await expect(
      service.detail(peerId, channelId, accepted.id),
    ).rejects.toMatchObject({ status: 404 });
    await db.telegramManagedPost.update({
      where: { id: stale.id },
      data: { title: 'new revision' },
    });
    await createPost('LOCAL', 5);
    failId = uncertain.telegramScheduledMessageIds[0];
    expect(
      await Promise.all([worker.processNext(), restartedWorker.processNext()]),
    ).toEqual(expect.arrayContaining([true, false]));
    const result = await detail(accepted.id);
    expect(result).toMatchObject({
      status: 'PARTIAL',
      total: 4,
      completed: 4,
      successful: 2,
      failed: 1,
      uncertain: 1,
      rescheduledCount: 1,
      locallyScheduledCount: 1,
    });
    expect(result.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          postId: native.id,
          status: 'SUCCESS',
          resultStage: 'RESCHEDULED',
          resultMessageIds: [
            String(+native.telegramScheduledMessageIds[0] + 10000),
          ],
        }),
        expect.objectContaining({ postId: uncertain.id, status: 'UNKNOWN' }),
        expect.objectContaining({
          postId: local.id,
          status: 'SUCCESS',
          resultStage: 'LOCAL_SCHEDULE_PRESERVED',
        }),
        expect.objectContaining({ postId: stale.id, status: 'FAILED' }),
      ]),
    );
    expect(dispatches).toEqual([
      native.telegramScheduledMessageIds[0],
      uncertain.telegramScheduledMessageIds[0],
    ]);
    expect(queueReads).toBe(1);
    expect(await restartedWorker.processNext()).toBe(false);
    const next = await admit();
    await restartedWorker.processNext();
    expect(
      (await detail(next.id)).items.find((item) => item.postId === uncertain.id)
        ?.status,
    ).toBe('FAILED');
    expect(dispatches.filter((id) => id === failId)).toHaveLength(1);
  });

  it('projects a late saved acknowledgement to the original batch without repeating cancellation or sending', async () => {
    const native = await createPost('TELEGRAM_NATIVE', 1);
    failId = native.telegramScheduledMessageIds[0];
    const accepted = await admit();
    await worker.processNext();
    expect(await detail(accepted.id)).toMatchObject({
      status: 'FAILED',
      uncertain: 1,
    });
    const receipt =
      await db.telegramManagedPostNativeRecovery.findUniqueOrThrow({
        where: { postId: native.id },
      });
    const newId = String(+failId + 10000);
    queue.push({
      id: newId,
      text: native.text!,
      date: native.scheduledAt!.toISOString(),
      hasMedia: false,
    });
    await new TelegramManagedPostNativeRecoveryStore(
      second as never,
    ).acknowledged({
      workspaceId,
      channelId,
      postId: native.id,
      owner: receipt.owner,
      newMessageIds: [newId],
    });
    await db.telegramManagedPost.update({
      where: { id: native.id },
      data: { deliveryClaimExpiresAt: new Date(0) },
    });
    const reconciliation = await admit();
    await restartedWorker.processNext();
    expect(await detail(accepted.id)).toMatchObject({
      status: 'SUCCESS',
      uncertain: 0,
      rescheduledCount: 1,
    });
    expect(await detail(reconciliation.id)).toMatchObject({
      status: 'SUCCESS',
      rescheduledCount: 1,
    });
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: native.id },
      }),
    ).toMatchObject({
      scheduledAt: native.scheduledAt,
      telegramScheduledMessageIds: [newId],
      telegramRemoteStatus: 'SCHEDULED',
    });
    expect(dispatches).toEqual([failId]);
  });

  it('restores untouched interrupted targets and continues another chunk after restart', async () => {
    for (let i = 0; i < 101; i++) await createPost('LOCAL', i);
    const accepted = await admit();
    const first =
      await db.telegramManagedPostRescheduleBatchItem.findFirstOrThrow({
        where: { operationId: accepted.id },
        orderBy: { position: 'asc' },
      });
    await db.telegramManagedPostRescheduleBatchItem.update({
      where: { id: first.id },
      data: { status: 'RUNNING' },
    });
    await db.telegramManagedPostRescheduleBatchOperation.update({
      where: { id: accepted.id },
      data: { status: 'RUNNING', claimToken: randomUUID(), dueAt: new Date(0) },
    });
    await worker.processNext();
    expect(await detail(accepted.id)).toMatchObject({
      status: 'PENDING',
      total: 101,
      completed: 100,
      successful: 100,
    });
    await restartedWorker.processNext();
    expect(await detail(accepted.id)).toMatchObject({
      status: 'SUCCESS',
      total: 101,
      completed: 101,
      locallyScheduledCount: 101,
    });
    expect(
      (await service.detail(actorId, channelId, accepted.id, 100)).items,
    ).toHaveLength(1);
    expect(dispatches).toHaveLength(0);
    expect(queueReads).toBe(0);
  });

  it('cancels an unstarted batch and rejects a changed destination before dispatch', async () => {
    await createPost('TELEGRAM_NATIVE', 1);
    const cancelled = await admit();
    expect(
      (await service.cancel(actorId, channelId, cancelled.id)).status,
    ).toBe('CANCELLED');
    expect(await worker.processNext()).toBe(false);
    const accepted = await admit();
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { telegramChatId: String(+chatId + 1) },
    });
    await restartedWorker.processNext();
    expect(await detail(accepted.id)).toMatchObject({
      status: 'FAILED',
      failed: 1,
    });
    expect(dispatches).toHaveLength(0);
    expect(queueReads).toBe(0);
  });
});
