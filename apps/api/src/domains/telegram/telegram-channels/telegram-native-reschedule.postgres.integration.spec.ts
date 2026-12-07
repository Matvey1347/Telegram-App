import { randomInt, randomUUID } from 'node:crypto';
import { PrismaClient, type TelegramManagedPost } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramNativeRescheduleService } from './telegram-native-reschedule.service';
import { TelegramNativeRescheduleWorker } from './telegram-native-reschedule-worker.service';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import {
  recoverAcknowledgedNativeReplacement,
  withOrdinaryNativeReplacement,
} from './telegram-managed-post-native-replacement';
import type { ManagedPostScheduleCheckpoints } from './telegram-managed-post-schedule-admission';
import { nativeRescheduleOwner } from './telegram-native-reschedule-store';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Durable native reschedule with PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let actorId: string;
  let otherId: string;
  let post: TelegramManagedPost;
  let sourceId: string;
  let chatId: string;
  let newMessageIds: string[];
  let scheduledAt: Date;
  let dispatches: number;
  let failure: 'NONE' | 'BEFORE_EFFECT' | 'AFTER_CANCEL' | 'AFTER_ACK';
  let service: TelegramNativeRescheduleService;
  let worker: TelegramNativeRescheduleWorker;
  let restartedWorker: TelegramNativeRescheduleWorker;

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

  function makeWorker(client: PrismaClient) {
    const store = new TelegramManagedPostNativeRecoveryStore(client as never);
    return new TelegramNativeRescheduleWorker(
      client as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: () =>
          Promise.resolve({
            publishManagedPost: async (
              workspace: string,
              channel: string,
              postId: string,
              time: Date,
              _mode: unknown,
              _actor: unknown,
              _native: unknown,
              _slot: unknown,
              checkpoints: ManagedPostScheduleCheckpoints,
            ) => {
              const original =
                await client.telegramManagedPost.findUniqueOrThrow({
                  where: { id: postId },
                });
              const command = checkpoints.ordinaryNativeReschedule!;
              return withOrdinaryNativeReplacement({
                prisma: client as never,
                post: original,
                channelReference: { telegramChatId: chatId } as never,
                access: {} as never,
                mtprotoClient: {} as never,
                scheduleAt: time,
                command,
                publish: async () => {
                  await client.$transaction((tx) =>
                    checkpoints.beforePreparationPersist!(tx),
                  );
                  const identity = {
                    workspaceId: workspace,
                    channelId: channel,
                    postId,
                    owner: command.owner,
                  };
                  await store.prepare({
                    ...identity,
                    sourceId,
                    scheduledAt: time,
                    previousScheduledAt: original.scheduledAt,
                    previousSourceId: original.sourceId,
                    oldMessageIds: original.telegramScheduledMessageIds,
                  });
                  if (failure === 'BEFORE_EFFECT')
                    throw new Error('Process stopped before remote effect');
                  await client.$transaction((tx) =>
                    checkpoints.beforeNativeDispatch!(tx),
                  );
                  await command.assertActive();
                  await store.start(identity, {
                    scheduledAt: original.scheduledAt!,
                    updatedAt: original.updatedAt,
                    sourceId,
                  });
                  dispatches++;
                  await store.cancelled(identity);
                  if (failure === 'AFTER_CANCEL')
                    throw new Error('Remote outcome unavailable');
                  await store.acknowledged({ ...identity, newMessageIds });
                  if (failure === 'AFTER_ACK')
                    throw new Error('Lost projection');
                  return client.$transaction(async (tx) => {
                    const saved = await tx.telegramManagedPost.update({
                      where: { id: postId, deliveryClaimOwner: command.owner },
                      data: {
                        scheduledAt: time,
                        telegramScheduledMessageIds: newMessageIds,
                        publicationSlotId: null,
                      },
                    });
                    await checkpoints.afterSchedulePersisted!(tx);
                    return saved;
                  });
                },
              });
            },
          }),
      } as never,
    );
  }

  beforeEach(async () => {
    const key = randomUUID();
    actorId = (
      await db.user.create({
        data: {
          email: `reschedule-${key}@example.invalid`,
          name: key,
          passwordHash: 'fixture',
        },
      })
    ).id;
    otherId = (
      await db.user.create({
        data: {
          email: `other-${key}@example.invalid`,
          name: key,
          passwordHash: 'fixture',
        },
      })
    ).id;
    workspaceId = (await db.workspace.create({ data: { name: key } })).id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId: actorId, role: 'owner' },
    });
    await db.workspaceMember.create({
      data: { workspaceId, userId: otherId, role: 'owner' },
    });
    chatId = String(randomInt(100000, 999999));
    const senderId = String(randomInt(10000, 99999));
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: key,
        telegramChatId: chatId,
        assignedMemberId: member.id,
        autoSyncEnabled: false,
      },
    });
    sourceId = (
      await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          telegramUserId: senderId,
          label: key,
          apiId: 'fixture',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
          status: 'connected',
        },
      })
    ).id;
    post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channel.id,
        assignedMemberId: member.id,
        title: key,
        text: key,
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramRemoteStatus: 'SCHEDULED',
        scheduledAt: new Date(Date.now() + 3_600_000),
        telegramScheduledMessageIds: ['301'],
        sourceType: 'MTPROTO',
        sourceId,
        nativeTelegramChatId: chatId,
        nativeTelegramUserId: senderId,
        origin: 'SYSTEM',
        telegramLinkSource: 'AUTO',
      },
    });
    scheduledAt = new Date(Math.floor((Date.now() + 7_200_000) / 1000) * 1000);
    newMessageIds = [String(randomInt(1000, 99999))];
    failure = 'NONE';
    dispatches = 0;
    worker = makeWorker(db);
    restartedWorker = makeWorker(second);
    service = new TelegramNativeRescheduleService(
      db as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      { wake: jest.fn() } as never,
    );
  });

  afterEach(async () => {
    await db.workspace.delete({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: { in: [actorId, otherId] } } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  const command = () => ({
    clientCommandId: `${Date.now()}:${randomUUID()}`,
    originalScheduledAt: post.scheduledAt!.toISOString(),
    scheduledAt: scheduledAt.toISOString(),
    expectedRevision: post.updatedAt.toISOString(),
  });
  const admit = (input = command()) =>
    service.admit(actorId, post.telegramChannelId, post.id, input);
  const detail = (id: string) =>
    service.detail(actorId, post.telegramChannelId, post.id, id);
  const current = () =>
    db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } });

  it('replays one admission across clients and projects the exact saved acknowledgement once', async () => {
    const input = command();
    const otherService = new TelegramNativeRescheduleService(
      second as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      { wake: jest.fn() } as never,
    );
    const [first, duplicate] = await Promise.all([
      admit(input),
      otherService.admit(actorId, post.telegramChannelId, post.id, input),
    ]);
    expect(first.id).toBe(duplicate.id);
    expect(first.status).toBe('PENDING');
    expect((await current()).scheduledAt).toEqual(post.scheduledAt);
    await expect(admit()).rejects.toMatchObject({ status: 409 });
    await expect(
      service.detail(
        otherId,
        post.telegramChannelId,
        post.id,
        input.clientCommandId,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await Promise.all([worker.processNext(), restartedWorker.processNext()]),
    ).toEqual(expect.arrayContaining([true, false]));
    const result = await detail(input.clientCommandId);
    const projection = await current();
    expect(result).toMatchObject({
      status: 'SUCCESS',
      scheduledAt: scheduledAt.toISOString(),
      resultMessageIds: newMessageIds,
      resultRevision: projection.updatedAt.toISOString(),
    });
    expect(projection).toMatchObject({
      scheduledAt,
      telegramScheduledMessageIds: newMessageIds,
      deliveryClaimOwner: null,
    });
    expect(dispatches).toBe(1);
  });

  it('executes the canonical publication path with the native admission and per-send fence after a pre-effect retry', async () => {
    const accepted = await admit();
    let transportAvailable = false;
    const transport = {
      publishPost: async (
        params: Parameters<TelegramMtprotoClient['publishPost']>[0],
      ) => {
        if (!transportAvailable)
          throw new Error('Controlled pre-effect read failure');
        expect(params.scheduleAt).toEqual(scheduledAt);
        expect(params.replacement?.messageIds).toEqual(
          post.telegramScheduledMessageIds,
        );
        params.replacement!.validate([
          {
            id: post.telegramScheduledMessageIds[0],
            text: post.text!,
            date: post.scheduledAt!.toISOString(),
            hasMedia: false,
          },
        ] as never);
        await params.beforeSend?.();
        expect(
          await db.telegramManagedPostScheduleAdmission.count({
            where: { postId: post.id },
          }),
        ).toBe(1);
        await params.replacement!.beforeChange();
        expect((await current()).scheduledAt).toEqual(post.scheduledAt);
        await params.replacement!.afterCancel?.();
        expect(params.beforeEachSend).toBeDefined();
        await params.beforeEachSend?.();
        dispatches++;
        return newMessageIds;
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
        db.telegramUserAccountIntegration.findUniqueOrThrow({
          where: { id: sourceId },
        }),
      accountCredentials: () => ({}),
    };
    const presentation = new TelegramManagedPostPresentationService({
      resolveInternalLinks: ({ text }: { text: string }) =>
        Promise.resolve(text),
    } as never);
    const revisions = new TelegramManagedPostRevisionStore(db as never);
    const journal = new TelegramManagedPostNativeRecoveryStore(db as never);
    const publisher = new TelegramManagedPostPublisherService(
      db as never,
      new TelegramManagedPostSendJournalService(db as never),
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
      journal,
    );
    const publication = new TelegramManagedPostPublicationService(
      db as never,
      transport as never,
      sources as never,
      {} as never,
      access as never,
      {} as never,
      presentation,
      revisions,
      {} as never,
      {} as never,
      publisher,
    );
    const canonicalWorker = new TelegramNativeRescheduleWorker(
      db as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: () => Promise.resolve(publication),
      } as never,
    );
    await canonicalWorker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('PENDING');
    expect((await current()).updatedAt).toEqual(post.updatedAt);
    expect(dispatches).toBe(0);
    await db.telegramManagedPostNativeRescheduleOperation.update({
      where: { id: accepted.id },
      data: { dueAt: new Date(0) },
    });
    transportAvailable = true;
    await canonicalWorker.processNext();
    expect(await detail(accepted.clientCommandId)).toMatchObject({
      status: 'SUCCESS',
      resultMessageIds: newMessageIds,
    });
    expect(await current()).toMatchObject({
      scheduledAt,
      telegramScheduledMessageIds: newMessageIds,
      deliveryClaimOwner: null,
      nativeTelegramChatId: chatId,
    });
    expect(
      await db.telegramManagedPostScheduleAdmission.count({
        where: { postId: post.id },
      }),
    ).toBe(0);
    expect(dispatches).toBe(1);
  });

  it('refuses a changed original revision without dispatch', async () => {
    const accepted = await admit();
    await db.telegramManagedPost.update({
      where: { id: post.id },
      data: { title: 'Changed after admission' },
    });
    await worker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('FAILED');
    expect(dispatches).toBe(0);
    expect((await current()).scheduledAt).toEqual(post.scheduledAt);
  });

  it('cancels only an untouched pending command', async () => {
    const accepted = await admit();
    expect(
      (
        await service.cancel(
          actorId,
          post.telegramChannelId,
          post.id,
          accepted.clientCommandId,
        )
      ).status,
    ).toBe('CANCELLED');
    expect(await worker.processNext()).toBe(false);
    expect(dispatches).toBe(0);
  });

  it('retries a prepared command without changing its original revision', async () => {
    const accepted = await admit();
    failure = 'BEFORE_EFFECT';
    await worker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('PENDING');
    expect((await current()).updatedAt).toEqual(post.updatedAt);
    await db.telegramManagedPostNativeRescheduleOperation.update({
      where: { id: accepted.id },
      data: { dueAt: new Date(0) },
    });
    failure = 'NONE';
    await restartedWorker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('SUCCESS');
    expect(dispatches).toBe(1);
  });

  it('retains uncertain cancellation and does not repeat it after restart', async () => {
    const accepted = await admit();
    failure = 'AFTER_CANCEL';
    await worker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('UNKNOWN');
    expect((await current()).deliveryClaimOwner).toBe(
      nativeRescheduleOwner(accepted.id),
    );
    expect(await restartedWorker.processNext()).toBe(false);
    expect(dispatches).toBe(1);
    await expect(admit()).rejects.toMatchObject({ status: 409 });
  });

  it('recovers an acknowledged replacement using exact remote evidence without redispatch', async () => {
    const accepted = await admit();
    failure = 'AFTER_ACK';
    await worker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('UNKNOWN');
    const owner = `reconcile:${randomUUID()}`;
    const claimed = await db.telegramManagedPost.update({
      where: { id: post.id },
      data: {
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    const queue = [
      {
        id: newMessageIds[0],
        date: scheduledAt.toISOString(),
        text: post.text,
        hasMedia: false,
      },
    ];
    await db.telegramChannel.update({
      where: { id: post.telegramChannelId },
      data: { telegramChatId: String(+chatId + 1) },
    });
    await expect(
      recoverAcknowledgedNativeReplacement({
        prisma: second as never,
        post: claimed,
        owner,
        queuesBySource: new Map([[sourceId, queue]]) as never,
      }),
    ).rejects.toThrow();
    expect((await detail(accepted.clientCommandId)).status).toBe('UNKNOWN');
    expect((await current()).scheduledAt).toEqual(post.scheduledAt);
    await db.telegramChannel.update({
      where: { id: post.telegramChannelId },
      data: { telegramChatId: chatId },
    });
    await expect(
      recoverAcknowledgedNativeReplacement({
        prisma: second as never,
        post: claimed,
        owner,
        queuesBySource: new Map([[sourceId, queue]]) as never,
      }),
    ).resolves.toBe(true);
    const projection = await current();
    expect(await detail(accepted.clientCommandId)).toMatchObject({
      status: 'SUCCESS',
      resultRevision: projection.updatedAt.toISOString(),
      resultMessageIds: newMessageIds,
    });
    expect(dispatches).toBe(1);
  });
});
