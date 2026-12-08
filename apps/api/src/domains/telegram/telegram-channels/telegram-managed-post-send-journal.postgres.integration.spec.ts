import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import { MANAGED_POST_MANUAL_ATTENTION } from './managed-post-uncertain-recovery';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { DueTaskSchedule } from '../../operations/scheduled-tasks/due-task-schedule';
import { admitManagedPostSchedule, persistLocalManagedPostSchedule, releaseManagedPostSchedule } from './telegram-managed-post-schedule-admission';
import { TelegramInviteSnapshotStore } from './telegram-invite-snapshot.store';
import { TelegramInviteSyncService } from './telegram-invite-sync.service';
import { TelegramInvitePersistenceService } from './telegram-invite-persistence.service';
import { AdCampaignInviteWindowsService } from '../../growth/ad-campaigns/ad-campaign-invite-windows.service';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';
import { TelegramManagedPostScheduledResetService } from './telegram-managed-post-scheduled-reset.service';
import { TelegramLocalRescheduleService } from './telegram-local-reschedule.service';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  TelegramManagedPostSendJournalService,
  managedPostSendPayloadHash,
  type ManagedPostSendInput,
} from './telegram-managed-post-send-journal.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import {
  deliverTelegramManagedPostViaBot,
  type TelegramBotDeliveryOperation,
} from './telegram-managed-post-bot-delivery';

// Explicit opt-in only. This suite never reads deployment configuration or starts Nest workers.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Publication durable ownership with real PostgreSQL', () => {
  let db: PrismaClient;
  let secondDb: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let channelId: string;
  let postId: string;
  let journal: TelegramManagedPostSendJournalService;
  let secondJournal: TelegramManagedPostSendJournalService;

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !['postgresql:', 'postgres:'].includes(target.protocol)
    ) {
      throw new Error(
        'Publication PostgreSQL tests require an explicitly configured localhost database',
      );
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    secondDb = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), secondDb.$connect()]);
    journal = new TelegramManagedPostSendJournalService(db as never);
    secondJournal = new TelegramManagedPostSendJournalService(
      secondDb as never,
    );
  });

  beforeEach(async () => {
    const fixtureId = randomUUID();
    const user = await db.user.create({
      data: {
        email: `publication-${fixtureId}@example.invalid`,
        name: 'Publication integration fixture',
        passwordHash: 'unusable-test-fixture',
      },
    });
    userId = user.id;
    const workspace = await db.workspace.create({
      data: { name: `Publication fixture ${fixtureId}` },
    });
    workspaceId = workspace.id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'admin' },
    });
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Isolated test channel',
        autoSyncEnabled: false,
        assignedMemberId: member.id,
      },
    });
    channelId = channel.id;
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: member.id,
        title: 'Scheduled test publication',
        text: 'Integration fixture only',
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        scheduledAt: new Date(Date.now() - 1000),
      },
    });
    postId = post.id;
  });

  afterEach(async () => {
    // Child records include a Restrict membership FK, so remove posts before their workspace.
    if (postId)
      await db.telegramManagedPost.deleteMany({
        where: { id: postId, workspaceId },
      });
    if (workspaceId)
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    if (userId) await db.user.deleteMany({ where: { id: userId } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), secondDb?.$disconnect()]);
  });

  it('admits one concurrent schedule for identical posts and keeps an uncertain send fenced', async () => {
    const first = await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });
    const second = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: first.assignedMemberId,
        title: 'A different internal title',
        text: first.text,
      },
    });
    const at = new Date('2090-04-13T09:18:22.125Z');
    try {
      const attempts = await Promise.allSettled([
        db.$transaction((tx) => admitManagedPostSchedule(tx, first, at)),
        secondDb.$transaction((tx) =>
          admitManagedPostSchedule(tx, second, new Date(at.getTime() + 160))),
      ]);
      expect(attempts.map((item) => item.status).sort()).toEqual(['fulfilled', 'rejected']);
      const [winner] = await db.telegramManagedPostScheduleAdmission.findMany({ where: { workspaceId } });
      const other = winner.postId === first.id ? second : first;
      await expect(db.$transaction((tx) => admitManagedPostSchedule(tx, other, at)))
        .rejects.toThrow(/needs reconciliation/);

      await db.$transaction(async (tx) => {
        await tx.telegramManagedPost.update({
          where: { id: winner.postId },
          data: { status: 'SCHEDULED', scheduledAt: at },
        });
        await releaseManagedPostSchedule(tx, winner.postId);
      });
      await expect(db.$transaction((tx) => admitManagedPostSchedule(tx, other, at)))
        .rejects.toThrow(/already scheduled/);
      const staleWinner = winner.postId === first.id ? first : second;
      await expect(db.$transaction((tx) => admitManagedPostSchedule(tx, staleWinner, at)))
        .rejects.toThrow(/changed during scheduling/);
      await db.$transaction((tx) =>
        admitManagedPostSchedule(tx, other, new Date(at.getTime() + 1_000)));
      expect(await db.telegramManagedPostScheduleAdmission.count({ where: { workspaceId } })).toBe(1);
    } finally {
      await db.telegramManagedPostScheduleAdmission.deleteMany({ where: { workspaceId } });
      await db.telegramManagedPost.delete({ where: { id: second.id } });
    }
  });

  function input(ordinal = 0): ManagedPostSendInput {
    return {
      postId,
      workspaceId,
      channelId,
      sourceType: 'BOT',
      sourceId: 'test-source-no-credentials',
      ordinal,
      payloadHash: managedPostSendPayloadHash({
        ordinal,
        text: 'Integration fixture only',
      }),
    };
  }
  async function eventually(assertion: () => Promise<void>) {
    let lastError: unknown;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        await assertion();
        return;
      } catch (error) {
        lastError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw lastError;
  }

  it('allows only one of two independent database clients to claim an operation', async () => {
    const outcomes = await Promise.allSettled([
      journal.begin(input()),
      secondJournal.begin(input()),
    ]);
    expect(
      outcomes.filter((outcome) => outcome.status === 'fulfilled'),
    ).toHaveLength(1);
    const rows = await db.telegramManagedPostSendOperation.findMany({
      where: { postId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'STARTED', attemptCount: 1 });
  });

  it('does not resend after Telegram accepted a request but the response was lost', async () => {
    const remote = jest.fn(async () => {
      throw new Error('Simulated lost response after remote acceptance');
    });
    await expect(
      journal.runOperation(input(), remote, () => ['1001']),
    ).rejects.toThrow('lost response');
    const persisted =
      await db.telegramManagedPostSendOperation.findUniqueOrThrow({
        where: { postId_ordinal: { postId, ordinal: 0 } },
      });
    expect(persisted.status).toBe('UNKNOWN');
    await expect(
      secondJournal.runOperation(input(), remote, () => ['1001']),
    ).rejects.toThrow('outcome is unknown');
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it('moves a future LOCAL deadline and preserves it when another worker starts delivery', async () => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000);
    const original = new Date(tomorrow).setUTCHours(18, 10, 0, 0);
    const target = new Date(new Date(tomorrow).setUTCHours(10, 10, 0, 0));
    const source = { sourceType: 'BOT' as const, sourceId: 'test-source-no-credentials' };
    const initial = await db.telegramManagedPost.update({
      where: { id: postId },
      data: { scheduledAt: new Date(original), ...source },
    });
    const moved = await persistLocalManagedPostSchedule(db as never, initial, target, source);
    expect(moved).toMatchObject({ status: 'SCHEDULED', scheduleMode: 'LOCAL', scheduledAt: target });
    await expect(persistLocalManagedPostSchedule(secondDb as never, initial, new Date(original), source))
      .rejects.toThrow('changed during scheduling');

    await journal.begin(input());
    const proposedLater = new Date(original);
    await expect(persistLocalManagedPostSchedule(secondDb as never, moved, proposedLater, source))
      .rejects.toThrow('changed during scheduling');
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toMatchObject({
      scheduledAt: target, status: 'SCHEDULED', scheduleMode: 'LOCAL',
    });
    expect(await db.telegramManagedPostSendOperation.findFirstOrThrow({ where: { postId } })).toMatchObject({ status: 'STARTED' });
    expect(await db.telegramManagedPostScheduleAdmission.count({ where: { postId } })).toBe(0);
  });

  it('leaves a due LOCAL publication in the delivery lane when a reschedule arrives late', async () => {
    const due = await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });
    const target = new Date(Date.now() + 60 * 60_000);
    await expect(persistLocalManagedPostSchedule(secondDb as never, due, target, {
      sourceType: 'BOT', sourceId: 'test-source-no-credentials',
    })).rejects.toThrow('changed during scheduling');
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toEqual(due);
    expect(await db.telegramManagedPostScheduleAdmission.count({ where: { postId } })).toBe(0);
  });

  it('checks the original LOCAL deadline again after a delayed admission transaction', async () => {
    const origin = new Date(Date.now() + 500);
    const initial = await db.telegramManagedPost.update({ where: { id: postId }, data: { scheduledAt: origin } });
    await expect(persistLocalManagedPostSchedule(secondDb as never, initial, new Date(Date.now() + 60_000), {
      sourceType: 'BOT', sourceId: 'test-source-no-credentials',
    }, async (tx) => { await tx.$executeRaw`SELECT pg_sleep(0.75)`; })).rejects.toThrow('changed during scheduling');
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toEqual(initial);
    expect(await db.telegramManagedPostScheduleAdmission.count({ where: { postId } })).toBe(0);
  });

  it('replays a committed LOCAL reschedule without moving the publication a second time', async () => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000);
    const original = new Date(new Date(tomorrow).setUTCHours(18, 10, 0, 0));
    const target = new Date(new Date(tomorrow).setUTCHours(10, 10, 0, 0));
    const initial = await db.telegramManagedPost.update({
      where: { id: postId },
      data: { scheduledAt: original, sourceType: 'BOT', sourceId: 'fixture' },
    });
    const scope = {
      workspace: async () => workspaceId,
      invalidateTelegramChannelReadCache: () => undefined,
    };
    const first = new TelegramLocalRescheduleService(db as never, scope as never);
    const resumed = new TelegramLocalRescheduleService(secondDb as never, scope as never);
    const command = {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      originalScheduledAt: original.toISOString(),
      scheduledAt: target.toISOString(),
      expectedRevision: initial.updatedAt.toISOString(),
    };
    const [accepted, replay] = await Promise.all([
      first.admit(userId, channelId, postId, command),
      resumed.admit(userId, channelId, postId, command),
    ]);
    expect(accepted).toEqual(replay);
    expect(accepted).toMatchObject(command);
    expect(await resumed.detail(userId, channelId, postId, command.clientCommandId)).toEqual(accepted);
    await expect(resumed.detail(randomUUID(), channelId, postId, command.clientCommandId)).rejects.toHaveProperty('status', 404);
    await expect(resumed.admit(userId, channelId, postId, {
      ...command, scheduledAt: new Date(+target + 60_000).toISOString(),
    })).rejects.toHaveProperty('status', 409);
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toMatchObject({
      status: 'SCHEDULED', scheduleMode: 'LOCAL', scheduledAt: target, updatedAt: new Date(accepted.resultRevision),
    });
    expect(await db.telegramManagedPostLocalRescheduleReceipt.count({ where: { workspaceId } })).toBe(1);
    expect(await db.telegramManagedPostSendOperation.count({ where: { postId } })).toBe(0);
  });

  it.each([{ prefix: [] }, { prefix: ['1022'] }])('bounds uncertain readback with acknowledged IDs $prefix', async ({ prefix }) => {
    const target = await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });
    const futureAt = new Date(Date.now() + 2 * 60 * 60_000);
    const future = await db.telegramManagedPost.create({
      data: {
        workspaceId, telegramChannelId: channelId, assignedMemberId: target.assignedMemberId,
        title: 'Independent accepted publication', status: 'SCHEDULED',
        scheduleMode: 'LOCAL', scheduledAt: futureAt,
      },
    });
    try {
      if (prefix.length) {
        await journal.runOperation(input(), async () => prefix, (ids) => ids);
        await db.telegramManagedPost.update({
          where: { id: postId },
          data: { telegramMessageIds: prefix },
        });
      }
      const firstSend = jest.fn(async () => { throw new Error('test lost ACK'); });
      await expect(journal.runOperation(input(prefix.length), firstSend, () => ['1023'])).rejects.toThrow('lost ACK');
      const readEvidence = () => db.telegramManagedPostSendOperation.findMany({ where: { postId }, orderBy: { ordinal: 'asc' } });
      const originalEvidence = await readEvidence();
      const publishManagedPost = jest.fn();
      const message = (id: string) => ({ id, text: target.text!, date: target.scheduledAt!.toISOString(), hasMedia: false, groupedId: null });
      const loadRemote = jest.fn(async () => ({
        published: prefix.map(message),
        // A coincident matching body is not causal publication evidence.
        recentPublished: [message('1023')],
      }));
      for (let attempt = 1; attempt <= 3; attempt++) {
        const client = attempt % 2 ? db : secondDb;
        const identity = new TelegramManagedPostIdentityService(client as never);
        const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
          client as never, { publishManagedPost } as never,
          (attempt % 2 ? journal : secondJournal),
          { resolve: async () => ({
            reconcileManagedPostIdentities: (params: Parameters<typeof identity.reconcile>[0]) =>
              identity.reconcile({ ...params, loadRemote, repairDependants: async () => undefined }),
          }) } as never,
        );
        await db.telegramManagedPost.update({
          where: { id: postId },
          data: { status: 'FAILED', deliveryNextAttemptAt: new Date(0) },
        });
        expect(await dispatcher.dispatch({ id: postId, workspaceId, telegramChannelId: channelId })).toBe(true);
        await eventually(async () => {
          expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toMatchObject({
            status: 'FAILED', deliveryClaimOwner: null,
            deliveryReconciliationAttempts: attempt, telegramMessageIds: prefix,
            deliveryNextAttemptAt: attempt === 3 ? null : expect.any(Date),
          });
        });
        if (attempt === 3) {
          await expect(dispatcher.dispatch({ id: postId, workspaceId, telegramChannelId: channelId }))
            .rejects.toThrow(MANAGED_POST_MANUAL_ATTENTION);
        }
      }
      expect(await readEvidence()).toEqual(originalEvidence);
      expect(firstSend).toHaveBeenCalledTimes(1);
      expect(loadRemote).toHaveBeenCalledTimes(3);
      expect(publishManagedPost).not.toHaveBeenCalled();
      expect(await new DueTaskSchedule(db as never).nextDueAt('telegram.managed_posts.publish_due')).toEqual(futureAt);
    } finally {
      await db.telegramManagedPost.delete({ where: { id: future.id } });
    }
  });

  it('recovers the original late ACK after exhausting the readback budget across workers', async () => {
    let entered!: () => void;
    let acknowledge!: (id: string) => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const send = jest.fn(() => {
      entered();
      return new Promise<string>((resolve) => { acknowledge = resolve; });
    });
    const operation = input();
    const inFlight = journal.runOperation(operation, send, (id) => [id]);
    await started;
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { status: 'FAILED', deliveryReconciliationAttempts: 2 },
    });

    const post = { id: postId, workspaceId, telegramChannelId: channelId };
    const readback = jest.fn(async () => undefined);
    const project = jest.fn(async () => {
      const ids = await secondJournal.runOperation(operation, send, (id) => [id]);
      await secondDb.telegramManagedPost.update({
        where: { id: postId },
        data: { status: 'PUBLISHED', telegramMessageIds: ids },
      });
    });
    const worker = (client: PrismaClient, sendJournal: TelegramManagedPostSendJournalService) =>
      new TelegramManagedPostDeliveryDispatcherService(
        client as never, { publishManagedPost: project } as never, sendJournal,
        { resolve: async () => ({ reconcileManagedPostIdentities: readback }) } as never,
      );

    const claims = await Promise.allSettled([
      worker(db, journal).dispatch(post),
      worker(secondDb, secondJournal).dispatch(post),
    ]);
    expect(claims.filter((result) => result.status === 'fulfilled' && result.value)).toHaveLength(1);
    await eventually(async () => {
      expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toMatchObject({
        status: 'FAILED', deliveryClaimOwner: null, deliveryNextAttemptAt: null,
        deliveryReconciliationAttempts: 3, lastError: MANAGED_POST_MANUAL_ATTENTION,
      });
    });
    expect(readback).toHaveBeenCalledTimes(1);
    expect(project).not.toHaveBeenCalled();
    const persisted = await db.telegramManagedPostSendOperation.findFirstOrThrow({ where: { postId } });
    expect(persisted).toMatchObject({ status: 'STARTED', payloadHash: operation.payloadHash });

    acknowledge('1023');
    await expect(inFlight).resolves.toEqual(['1023']);
    const restarted = worker(secondDb, secondJournal);
    expect(await restarted.dispatch(post)).toBe(true);
    await eventually(async () => {
      expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toMatchObject({
        status: 'PUBLISHED', telegramMessageIds: ['1023'], deliveryClaimOwner: null,
      });
    });
    expect(await db.telegramManagedPostSendOperation.findUniqueOrThrow({ where: { id: persisted.id } }))
      .toMatchObject({ status: 'ACKED', messageIds: ['1023'], payloadHash: operation.payloadHash });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('admits a fresh LOCAL deadline even when historical recovery fills a batch', async () => {
    const target = await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });
    const scheduledAt = new Date(Date.now() - 1_000);
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { status: 'SCHEDULED', scheduleMode: 'LOCAL', scheduledAt },
    });
    const historicalAt = new Date(+scheduledAt - 60_000);
    await db.telegramManagedPost.createMany({
      data: Array.from({ length: 25 }, (_, index) => ({
        title: `Historical operation ${index}`,
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: target.assignedMemberId,
        status: 'FAILED',
        scheduleMode: 'LOCAL',
        scheduledAt: historicalAt,
        deliveryNextAttemptAt: historicalAt,
        deliveryAttemptCount: 428,
      })),
    });
    const admitted: string[] = [];
    const service = new TelegramManagedPostReconciliationService(
      secondDb as never, {} as never, {} as never, {} as never,
      { isProductionDeliveryRuntime: () => true } as never,
      {} as never, {} as never, {} as never, {} as never,
      { dispatch: async ({ id }: { id: string }) => {
        admitted.push(id);
        return true;
      } } as never,
    );
    await service.publishDueLocallyScheduledManagedPosts();
    expect(admitted).toHaveLength(26);
    expect(admitted).toContain(postId);
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }))
      .toMatchObject({ scheduledAt });
  });

  it('resumes a rate-limited follow-up without repeating its acknowledged prefix', async () => {
    const operations: TelegramBotDeliveryOperation[] = [0, 1].map(
      (ordinal) => ({
        method: 'sendMessage',
        body: { text: `Integration part ${ordinal}` },
        expectedMessageCount: 1,
        messageIds: (result) => [(result as { id: string }).id],
      }),
    );
    let rateLimited = true;
    const remote = jest.fn(
      async (_method: string, body: Record<string, unknown>) => {
        if (body.text === 'Integration part 1' && rateLimited)
          throw {
            explicitRejected: true,
            errorCode: 429,
            retryAfterSeconds: 1,
          };
        return { id: body.text === 'Integration part 0' ? '1001' : '1002' };
      },
    );
    const deliver = async (prefix: string[]) =>
      deliverTelegramManagedPostViaBot({
        operations,
        journaledMessageIds: prefix,
        call: remote,
        executeOperation: (operation, ordinal) =>
          journal.runOperation(
            {
              ...input(ordinal),
              payloadHash: managedPostSendPayloadHash({
                method: operation.method,
                body: operation.body,
              }),
            },
            () => remote(operation.method, operation.body),
            operation.messageIds,
          ),
        persist: async (messageIds) => {
          await db.telegramManagedPost.update({
            where: { id: postId },
            data: { telegramMessageIds: messageIds },
          });
        },
      });
    await expect(deliver([])).rejects.toMatchObject({ errorCode: 429 });
    await expect(deliver(['1001'])).rejects.toThrow('retry is not due');
    const partial = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    expect(partial.telegramMessageIds).toEqual(['1001']);
    await db.telegramManagedPostSendOperation.update({
      where: { postId_ordinal: { postId, ordinal: 1 } },
      data: { retryAt: new Date(Date.now() - 1) },
    });
    rateLimited = false;
    await expect(deliver(partial.telegramMessageIds)).resolves.toEqual([
      '1001',
      '1002',
    ]);
    expect(
      remote.mock.calls.filter(
        ([, body]) => body.text === 'Integration part 0',
      ),
    ).toHaveLength(1);
    expect(
      await db.telegramManagedPostSendOperation.count({
        where: { postId, status: 'ACKED' },
      }),
    ).toBe(2);
  });

  it('fences Folder VP fallback during native admission and after a lost response', async () => {
    const now = new Date();
    const bookedAt = new Date(now.getTime() + 3_000);
    const folder = await db.mutualPromotionFolder.create({
      data: {
        workspaceId,
        createdByUserId: userId,
        title: 'Folder VP admission fixture',
        status: 'ACTIVE',
        startsAt: new Date(now.getTime() - 60_000),
        endsAt: new Date(now.getTime() + 60_000),
      },
    });
    try {
      const link = await db.telegramInviteLink.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          name: 'Synthetic Folder VP link',
          url: `https://example.invalid/${randomUUID()}`,
        },
      });
      const participant = await db.mutualPromotionFolderParticipant.create({
        data: {
          workspaceId,
          folderId: folder.id,
          telegramChannelId: channelId,
          inviteLinkId: link.id,
          role: 'PUBLISHER',
          inviteLinkMode: 'REUSABLE',
        },
      });
      const folderPost = await db.mutualPromotionFolderPost.create({
        data: {
          workspaceId,
          folderId: folder.id,
          title: 'Folder VP lost response',
          scheduledAt: bookedAt,
          position: 0,
        },
      });
      await db.mutualPromotionPostDelivery.create({
        data: {
          workspaceId,
          folderPostId: folderPost.id,
          participantId: participant.id,
          telegramChannelId: channelId,
          managedPostId: postId,
        },
      });
      const post = await db.telegramManagedPost.update({
        where: { id: postId },
        data: { status: 'DRAFT', scheduleMode: null, scheduledAt: bookedAt },
      });
      const publishManagedPost = jest.fn();
      const fallback = new TelegramManagedPostDeliveryDispatcherService(
        secondDb as never,
        { publishManagedPost } as never,
        secondJournal,
        {} as never,
      );
      const dispatch = () =>
        fallback.dispatch({
          id: postId,
          workspaceId,
          telegramChannelId: channelId,
        });
      let markHeld!: () => void;
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        markHeld = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const native = db.$transaction(async (tx) => {
        await admitManagedPostSchedule(tx, post, bookedAt, undefined, true);
        markHeld();
        await gate;
      });
      try {
        await Promise.race([held, native]);
        await expect(dispatch()).resolves.toBe(false);
      } finally {
        release();
        await native;
      }

      const remote = jest
        .fn()
        .mockRejectedValue(new Error('Lost Telegram response'));
      await expect(remote()).rejects.toThrow('Lost Telegram response');
      await new Promise<void>((resolve) =>
        setTimeout(resolve, Math.max(0, bookedAt.getTime() - Date.now() + 10)),
      );
      await expect(dispatch()).resolves.toBe(false);
      await secondDb.telegramManagedPost.update({
        where: { id: postId },
        data: { status: 'FAILED' },
      });
      await expect(dispatch()).resolves.toBe(false);
      await expect(
        db.telegramManagedPost.findUnique({ where: { id: postId } }),
      ).resolves.toMatchObject({
        status: 'FAILED',
        scheduleMode: null,
        scheduledAt: bookedAt,
        deliveryClaimOwner: null,
        deliveryAttemptCount: 0,
      });
      await expect(
        db.telegramManagedPostScheduleAdmission.findUnique({
          where: { postId },
        }),
      ).resolves.toMatchObject({ postId, workspaceId, channelId });
      expect(remote).toHaveBeenCalledTimes(1);
      expect(publishManagedPost).not.toHaveBeenCalled();
    } finally {
      await db.telegramManagedPostScheduleAdmission.deleteMany({
        where: { postId },
      });
      await db.mutualPromotionFolder.delete({ where: { id: folder.id } });
    }
  });

  it('fences two dispatcher instances so exactly one publishes a post', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let completed = false;
    const remote = jest.fn(async () => {
      await gate;
      return ['1003'];
    });
    const publisher = {
      publishManagedPost: jest.fn(async () => {
        const ids = await journal.runOperation(
          input(),
          remote,
          (value) => value,
        );
        await db.telegramManagedPost.update({
          where: { id: postId },
          data: {
            status: 'PUBLISHED',
            telegramMessageIds: ids,
            publishedAt: new Date(),
          },
        });
        completed = true;
      }),
    };
    const moduleRef = {
      resolve: jest
        .fn()
        .mockRejectedValue(new Error('No reconciliation expected')),
    };
    const dispatchers = [
      new TelegramManagedPostDeliveryDispatcherService(
        db as never,
        publisher as never,
        journal,
        moduleRef as never,
      ),
      new TelegramManagedPostDeliveryDispatcherService(
        secondDb as never,
        publisher as never,
        secondJournal,
        moduleRef as never,
      ),
    ];
    try {
      const claims = await Promise.all(
        dispatchers.map((dispatcher) =>
          dispatcher.dispatch({
            id: postId,
            workspaceId,
            telegramChannelId: channelId,
          }),
        ),
      );
      expect(claims.filter(Boolean)).toHaveLength(1);
      await eventually(async () => {
        expect(remote).toHaveBeenCalledTimes(1);
      });
    } finally {
      release();
    }
    await eventually(async () => {
      const post = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
      });
      expect(completed).toBe(true);
      expect(post).toMatchObject({
        status: 'PUBLISHED',
        deliveryClaimOwner: null,
        telegramMessageIds: ['1003'],
      });
    });
    expect(publisher.publishManagedPost).toHaveBeenCalledTimes(1);
    expect(moduleRef.resolve).not.toHaveBeenCalled();
  });

  it('admits one native cancellation across two Prisma clients and fences a lost acknowledgement', async () => {
    const telegramChatId = '700000000';
    const scheduleAt = new Date(Date.now() + 300_000);
    const post = await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        scheduleMode: 'TELEGRAM_NATIVE',
        scheduledAt: scheduleAt,
        sourceType: 'MTPROTO',
        sourceId: 'pinned-sender',
        telegramScheduledMessageIds: ['812'],
      },
      include: { telegramChannel: true },
    });
    post.telegramChannel.telegramChatId = telegramChatId;
    const deleteScheduledPost = jest.fn(async () => { throw new Error('lost acknowledgement'); });
    const getScheduledHistory = jest.fn(async () => [{
      id: '812', date: scheduleAt.toISOString(), hasMedia: false, text: post.text,
    }]);
    const service = (client: PrismaClient) => new TelegramManagedPostPublicationService(
      client as never,
      { deleteScheduledPost, getScheduledHistory } as never,
      {} as never, {} as never,
      {
        connectedAccount: async () => ({ id: 'pinned-sender' }),
        mtprotoChannelReference: () => ({ telegramChatId }),
        accountCredentials: () => ({}),
      } as never,
      {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    );
    const results = await Promise.allSettled([
      service(db).cancelScheduledManagedPost(workspaceId, post),
      service(secondDb).cancelScheduledManagedPost(workspaceId, post),
    ]);
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(deleteScheduledPost).toHaveBeenCalledTimes(1);
    expect(getScheduledHistory).toHaveBeenCalledTimes(1);
    expect(await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toMatchObject({
      status: 'SCHEDULED', deliveryClaimOwner: expect.stringMatching(/^native-cancel:/),
      deliveryClaimExpiresAt: new Date('9999-12-31T00:00:00Z'), telegramScheduledMessageIds: ['812'],
    });
  });

  it('protects a held claim when group publish cannot cancel the old schedule', async () => {
    const post = await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });
    const group = await db.postGroup.create({ data: {
      workspaceId, telegramChannelId: channelId, title: 'Test group', createdByMemberId: post.assignedMemberId,
    } });
    await db.telegramManagedPost.update({ where: { id: postId }, data: {
      groupId: group.id, telegramScheduledMessageIds: ['812'],
      deliveryClaimOwner: 'other-worker', deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
    } });
    const publish = jest.fn();
    const service = new TelegramManagedPostGroupBulkService(db as never,
      { workspace: async () => workspaceId } as never, { normalizePostGroupNumbering: async () => {} } as never,
      { cancelScheduledManagedPost: async () => { throw new Error('claim held'); }, publishManagedPost: publish } as never);
    const outcome = await service.publishPostGroup(userId, group.id, {});
    expect(outcome.results[0]).toMatchObject({ action: 'FAILED', newStatus: 'SCHEDULED' });
    expect(publish).not.toHaveBeenCalled();
    expect(await secondDb.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toMatchObject({
      status: 'SCHEDULED', deliveryClaimOwner: 'other-worker', telegramScheduledMessageIds: ['812'],
    });
    await db.postGroup.delete({ where: { id: group.id } });
  });

  it('keeps the native cancellation ACK across a failed reset transaction', async () => {
    const scheduledAt = new Date(Date.now() + 300_000);
    const telegramChatId = '700000001';
    await db.telegramChannel.update({ where: { id: channelId }, data: { telegramChatId } });
    await db.telegramManagedPost.update({ where: { id: postId }, data: {
      scheduleMode: 'TELEGRAM_NATIVE', scheduledAt, sourceType: 'MTPROTO', sourceId: 'original',
      telegramScheduledMessageIds: ['812'], telegramRemoteStatus: 'SCHEDULED',
    } });
    const queue = ['812', '900'];
    const deleteScheduledPost = jest.fn(async ({ messageIds }: { messageIds: string[] }) => {
      for (const id of messageIds) queue.splice(queue.indexOf(id), 1);
    });
    const publication = new TelegramManagedPostPublicationService(
      db as never, { deleteScheduledPost, getScheduledHistory: async () => queue.map((id) => ({
        id, date: scheduledAt.toISOString(), hasMedia: false, text: 'Integration fixture only',
      })) } as never, {} as never, {} as never, {
        connectedAccount: async () => ({ id: 'original' }),
        mtprotoChannelReference: () => ({ telegramChatId }), accountCredentials: () => ({}),
      } as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    );
    const createManagedPostRevisions = jest.fn().mockRejectedValueOnce(new Error('DB transaction failed'));
    const service = new TelegramManagedPostScheduledResetService(
      db as never, { workspace: async () => workspaceId, invalidateTelegramChannelReadCache: () => {} } as never,
      { createManagedPostRevisions } as never, {} as never, publication, {} as never,
    );
    expect((await service.resetChannelScheduledPosts(userId, channelId, [postId])).results[0]).toMatchObject({
      status: 'FAILED', remoteDeletedCount: 1,
    });
    expect(await secondDb.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } })).toMatchObject({
      status: 'SCHEDULED', deliveryClaimOwner: expect.stringMatching(/^native-cancel-acked:/),
    });
    expect((await service.resetChannelScheduledPosts(userId, channelId, [postId, 'outside'])).results).toMatchObject([
      { status: 'DRAFTED' }, { status: 'SKIPPED' },
    ]);
    expect(deleteScheduledPost).toHaveBeenCalledTimes(1);
    expect(queue).toEqual(['900']);
  });

  it('prevents an older window result from overwriting a newer attempt or an ABA configuration', async () => {
    const campaign = await db.adCampaign.create({ data: {
      workspaceId, telegramChannelId: channelId, title: 'Window fixture', currency: 'USD',
      price: 1, priceInPrimaryCurrency: 1, exchangeRateToPrimary: 1,
    } });
    const link = await db.telegramInviteLink.create({ data: {
      workspaceId, telegramChannelId: channelId, adCampaignId: campaign.id,
      name: 'Window fixture', url: 'https://example.invalid/' + randomUUID(),
    } });
    const old = await db.adCampaignInviteLinkWindow.create({ data: {
      adCampaignId: campaign.id, inviteLinkId: link.id, fromDate: '2025-05-09', timezone: 'UTC',
    } });
    const workspaces = { resolveWorkspaceIdForUser: async () => workspaceId };
    function hold() {
      let release!: () => void;
      let entered!: () => void;
      const started = new Promise<void>((resolve) => { entered = resolve; });
      const wait = new Promise<void>((resolve) => { release = resolve; });
      const service = new AdCampaignInviteWindowsService(db as never, workspaces as never, {
        register: async () => { entered(); await wait; return { joinedWithinPeriod: 99, pendingWithinPeriod: 99 }; },
      } as never);
      return { release, started, completion: service.refresh(userId, campaign.id) };
    }
    const newer = new AdCampaignInviteWindowsService(secondDb as never, workspaces as never, {
      register: async () => ({ joinedWithinPeriod: 0, pendingWithinPeriod: 2 }),
    } as never);
    const older = hold();
    await older.started;
    await newer.refresh(userId, campaign.id);
    older.release();
    await older.completion;
    expect(await db.adCampaignInviteLinkWindow.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({
      joinedCount: 0, pendingCount: 2, lastAttemptStatus: 'SUCCESS',
    });
    const beforeEdit = hold();
    await beforeEdit.started;
    await newer.set(userId, campaign.id, { windows: [{ inviteLinkId: link.id, fromDate: '2025-05-10' }] });
    await newer.set(userId, campaign.id, { windows: [{ inviteLinkId: link.id, fromDate: old.fromDate }] });
    beforeEdit.release();
    await beforeEdit.completion;
    expect(await db.adCampaignInviteLinkWindow.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({
      fromDate: old.fromDate, joinedCount: 0, pendingCount: 2, lastAttemptStatus: 'SUCCESS',
    });
  });

  it('starts ordinary replacement against the original instant and revision, retaining the new instant in the journal', async () => {
    const sourceId = 'original';
    const previous = new Date(Date.now() + 300_000);
    const next = new Date(previous.getTime() + 60_000);
    const owner = 'reschedule:' + randomUUID();
    const post = await db.telegramManagedPost.update({ where: { id: postId }, data: {
      scheduledAt: previous, scheduleMode: 'TELEGRAM_NATIVE', sourceType: 'MTPROTO', sourceId,
      telegramScheduledMessageIds: ['812'], deliveryClaimOwner: owner, deliveryClaimExpiresAt: next,
    } });
    const store = new TelegramManagedPostNativeRecoveryStore(db as never);
    const identity = { postId, workspaceId, channelId, owner };
    await store.prepare({ ...identity, sourceId, scheduledAt: next, previousScheduledAt: previous,
      previousSourceId: sourceId, oldMessageIds: ['812'] });
    await expect(store.start(identity, { scheduledAt: previous, sourceId, updatedAt: new Date(0) })).rejects.toThrow();
    await store.start(identity, { scheduledAt: previous, sourceId, updatedAt: post.updatedAt });
    await store.failed(identity);
    await expect(store.prepare({ ...identity, sourceId, scheduledAt: next, previousScheduledAt: previous,
      previousSourceId: sourceId, oldMessageIds: ['812'] })).rejects.toThrow();
    expect(await store.read(postId, workspaceId, channelId)).toMatchObject({
      status: 'UNKNOWN', originalScheduledAt: previous, originalSourceId: sourceId,
      scheduledAt: next, oldMessageIds: ['812'],
    });
    const restarted = new TelegramManagedPostNativeRecoveryStore(secondDb as never);
    await expect(restarted.acknowledged({ ...identity, owner: randomUUID(), newMessageIds: ['815'] })).rejects.toThrow();
    await restarted.cancelled(identity);
    await restarted.acknowledged({ ...identity, newMessageIds: ['815'] });
    expect(await restarted.read(postId, workspaceId, channelId)).toMatchObject({
      status: 'ACKED', originalScheduledAt: previous, originalSourceId: sourceId,
      scheduledAt: next, oldMessageIds: ['812'], newMessageIds: ['815'], cancelledAt: expect.any(Date),
    });
  });

  it('stores an unobserved counter separately from confirmed zero in the link and its snapshot', async () => {
    const linkPayload = {
      url: 'https://example.invalid/' + randomUUID(),
      telegramCreatorUserId: '404', title: 'Fixture', requestNeeded: true,
      createdAt: new Date(), usage: 0, requested: 0, usageObserved: true, requestedObserved: false,
    };
    const snapshots = new TelegramInviteSnapshotStore(db as never);
    const persistence = new TelegramInvitePersistenceService(db as never, {} as never);
    const service = new TelegramInviteSyncService(
      db as never, {} as never, {} as never, {} as never,
      { notifyInviteLinksProgress: async () => {} } as never,
      {} as never, {} as never, persistence, {} as never, snapshots,
    );
    const result = await service.persistInviteLinkFromRemote({
      workspaceId, channelId, link: linkPayload as never,
      maps: { memberByTelegramUserId: new Map(), memberByUsername: new Map(),
        memberByMtprotoUsername: new Map() } as never,
      processedCount: 1, totalLinks: 1, warnings: [], progressStep: { current: 1, total: 1 },
    });
    const stored = await db.telegramInviteLink.findUniqueOrThrow({ where: { id: result.upserted.id } });
    expect(stored).toMatchObject({ joinedCount: 0, joinedObserved: true, requestedObserved: false, requestedObservedAt: null });
    await snapshots.persistInviteLinkSnapshots({ workspaceId, channelId, syncedAt: new Date(), links: [{
      ...result.upserted, joinedCount: result.joinedObservation, requestedCount: result.requestedObservation,
    }] });
    expect(await db.telegramInviteLinkSnapshot.findFirstOrThrow({ where: { inviteLinkId: stored.id } })).toMatchObject({
      joinedCount: 0, requestedCount: null,
    });
  });

});
