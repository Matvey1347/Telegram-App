import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { ScheduledCancellationRejected } from '@api/telegram/shared/mtproto/telegram-scheduled-cancellation-ack';
import { createTelegramChannelsTestHarness } from './__fixtures__/telegram-channels.test-harness';
import { TelegramManagedPostMediaStorageService } from './telegram-managed-post-media-storage.service';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import {
  admitManagedPostSchedule,
  persistLocalManagedPostSchedule,
  releaseManagedPostSchedule,
} from './telegram-managed-post-schedule-admission';
import { TelegramInviteSnapshotStore } from './telegram-invite-snapshot.store';
import { TelegramInviteSyncService } from './telegram-invite-sync.service';
import { TelegramInvitePersistenceService } from './telegram-invite-persistence.service';
import { AdCampaignInviteWindowsService } from '../../growth/ad-campaigns/ad-campaign-invite-windows.service';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';
import { TelegramManagedPostScheduledResetService } from './telegram-managed-post-scheduled-reset.service';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  TelegramManagedPostSendJournalService,
  managedPostSendPayloadHash,
  type ManagedPostSendInput,
} from './telegram-managed-post-send-journal.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { ADVERTISE_SYSTEM_GROUP_KEY } from './telegram-channels.internal';
import { TelegramManagedPostBulkService } from './telegram-managed-post-bulk.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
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
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    secondDb = testPrismaClient({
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
    expect(await db.telegramManagedPost.count({ where: { id: postId } })).toBe(
      0,
    );
    expect(await db.workspace.count({ where: { id: workspaceId } })).toBe(0);
    expect(await db.user.count({ where: { id: userId } })).toBe(0);
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), secondDb?.$disconnect()]);
  });

  it.each(['move', 'claim', 'revision'])(
    'does not apply a stale native identity after a concurrent %s',
    async (change) => {
      const stale = await db.telegramManagedPost.update({
        where: { id: postId },
        data: { scheduleMode: 'TELEGRAM_NATIVE' },
      });
      await secondDb.telegramManagedPost.update({
        where: { id: postId },
        data:
          change === 'move'
            ? { scheduledAt: new Date(stale.scheduledAt!.getTime() + 60_000) }
            : change === 'claim'
              ? { deliveryClaimOwner: 'another-operation' }
              : { scheduleIntentRevision: { increment: 1 } },
      });
      const identity = new TelegramManagedPostIdentityService(db as never);
      await expect(
        identity.updateIdentityIfUnchanged(stale, { status: 'PUBLISHED' }),
      ).resolves.toBe(false);
      expect(
        (
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: postId },
          })
        ).status,
      ).toBe('SCHEDULED');
    },
  );

  /** The real publisher and journal; only the Telegram boundary is stubbed. */
  function publisherWith(
    remote: jest.Mock,
    resolveText: () => Promise<string>,
  ) {
    const source = {
      sourceType: 'BOT',
      sourceId: randomUUID(),
      permissions: { canPostMessages: true },
    };
    return new TelegramManagedPostPublisherService(
      db as never,
      journal,
      {} as never,
      { sourcesForChannel: jest.fn().mockResolvedValue([source]) } as never,
      { call: remote } as never,
      {
        botTokenForSource: () => Promise.resolve('test-only'),
        botChatId: () => '-100123',
        mtprotoChannelReference: () => ({ telegramChatId: '-100123' }),
        isCapabilityStale: () => false,
        telegramMessageUrlsForPost: () => [],
      } as never,
      {
        resolveInternalPostLinksForPublish: resolveText,
        renderManagedPostText: (text: string) => ({
          textHtmlParts: [text],
          publishMode: 'TEXT_ONLY',
        }),
      } as never,
      { createManagedPostRevision: jest.fn() } as never,
      { normalizePostGroupNumbering: jest.fn() } as never,
      { persistImageUrls: () => Promise.resolve([]) } as never,
      {
        restoreCustomEmojiAfterBotDelivery: jest
          .fn()
          .mockResolvedValue(undefined),
      } as never,
      {} as never,
    );
  }

  it('confirms an overdue native post when its identical predecessor was cancelled before the slot', async () => {
    const slot = new Date(Date.now() - 3_600_000);
    const post = await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        text: 'ZZ-291 local acceptance',
        scheduleMode: 'TELEGRAM_NATIVE',
        scheduledAt: slot,
        telegramScheduledMessageIds: ['46'],
        telegramIdVerificationStatus: 'MISSING',
      },
    });
    await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: post.assignedMemberId,
        title: 'cancelled twin',
        text: post.text,
        status: 'PUBLISHED',
        scheduledAt: slot,
        telegramScheduledMessageIds: ['45'],
        telegramRemoteStatus: 'AUTO_DELETED',
        lastTelegramSyncedAt: new Date(slot.getTime() - 60_000),
      },
    });
    const identity = new TelegramManagedPostIdentityService(db as never);
    const result = await identity.reconcile({
      workspaceId,
      postId,
      explicit: true,
      preserveUnresolved: true,
      loadRemote: async () => ({
        published: [],
        recentPublished: [
          {
            id: '94',
            text: 'ZZ-291 local acceptance',
            hasMedia: false,
            groupedId: null,
            date: new Date(slot.getTime() + 1_000).toISOString(),
          },
        ],
      }),
      repairDependants: async () => undefined,
    });
    expect(result.verified).toBe(1);
    const saved = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    expect(saved).toMatchObject({
      status: 'PUBLISHED',
      telegramMessageIds: ['94'],
      telegramScheduledMessageIds: [],
    });
  });

  function postEditor(client: PrismaClient) {
    const editor = createTelegramChannelsTestHarness(
      client.$extends({}) as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    editor['workspace'] = jest.fn().mockResolvedValue(workspaceId);
    editor['createManagedPostRevision'] = jest.fn();
    return editor;
  }

  it.each([
    'Rich first',
    'ordinary first',
    'prepared URL first',
    'prepared URL second',
    'prepared URL in flight',
    'concurrent prepared URL',
    'concurrent',
    'legacy conversion',
    'ADVERTISE',
    'MUTUAL_PROMOTION',
    'stored ADVERTISE',
    'stored MUTUAL_PROMOTION',
    'stored prepared URL ADVERTISE',
    'stored prepared URL MUTUAL_PROMOTION',
    'concurrent edits',
  ])(
    'rejects duplicate one-photo schedules with different delivery modes (%s)',
    async (order) => {
      const photo = 'https://example.com/original.jpg';
      const prepared = 'https://storage.example.com/prepared.jpg';
      const draftData = {
        status: 'DRAFT',
        origin: 'SYSTEM',
        scheduledAt: null,
        text: '**' + 'Long formatted caption. '.repeat(60) + '**',
      } as const;
      const rich = await db.telegramManagedPost.update({
        where: { id: postId },
        data: { ...draftData, imageUrls: [photo] },
      });
      const ordinary = await db.telegramManagedPost.create({
        data: {
          ...draftData,
          imageUrls: [order.includes('prepared URL') ? prepared : photo],
          workspaceId,
          telegramChannelId: channelId,
          title: 'The same caption and photo',
          assignedMemberId: rich.assignedMemberId,
        },
      });
      const at = new Date(Date.now() + 300_000);
      const bot = { sourceId: 'bot', sourceType: 'BOT' } as const;
      const scheduleRich = () =>
        persistLocalManagedPostSchedule(
          db as never,
          rich,
          at,
          bot,
          {},
          {
            imageUrls: [prepared],
            mediaItems: [{ kind: 'PHOTO', url: prepared }],
          },
        );
      const scheduleOrdinary = (post = ordinary) =>
        persistLocalManagedPostSchedule(secondDb as never, post, at, bot);
      const systemKey = ['ADVERTISE', 'MUTUAL_PROMOTION'].find((key) =>
        order.endsWith(key),
      );
      try {
        if (order === 'concurrent edits') {
          await scheduleRich();
          const other = await db.telegramManagedPost.update({
            where: { id: ordinary.id },
            data: { text: 'Different caption' },
          });
          await scheduleOrdinary(other);
          const text = 'Shared new caption';
          const results = await Promise.allSettled([
            postEditor(db).updateManagedPost(userId, channelId, rich.id, {
              text,
            }),
            postEditor(secondDb).updateManagedPost(
              userId,
              channelId,
              ordinary.id,
              { text },
            ),
          ]);
          expect(results.map((result) => result.status).sort()).toEqual([
            'fulfilled',
            'rejected',
          ]);
          expect(
            await db.telegramManagedPost.count({
              where: {
                workspaceId,
                status: 'SCHEDULED',
                scheduledAt: at,
                text,
              },
            }),
          ).toBe(1);
          return;
        }
        if (order === 'prepared URL in flight') {
          await secondDb.$transaction((tx) =>
            admitManagedPostSchedule(tx, ordinary, at),
          );
          await expect(scheduleRich()).rejects.toThrow('needs reconciliation');
          return;
        }
        if (order === 'legacy conversion' || systemKey) {
          if (order.startsWith('stored ')) {
            await scheduleRich();
          } else {
            // The projection written by #1384 after native cancellation.
            await db.telegramManagedPost.update({
              where: { id: rich.id },
              data: {
                status: 'SCHEDULED',
                scheduleMode: 'LOCAL',
                botOnlySchedule: true,
                publishMode: 'RICH_MESSAGE',
                sourceType: 'BOT',
                sourceId: bot.sourceId,
                telegramRemoteStatus: 'NONE',
                telegramScheduledMessageIds: [],
                scheduledAt: at,
                imageUrls: [prepared],
                mediaItems: [{ kind: 'PHOTO', url: prepared }],
              },
            });
          }
          if (systemKey) {
            const systemPost = await db.telegramManagedPost.update({
              where: { id: ordinary.id },
              data: {
                group: {
                  create: {
                    workspaceId,
                    telegramChannelId: channelId,
                    createdByMemberId: ordinary.assignedMemberId,
                    title: systemKey,
                    systemKey,
                    isSystem: true,
                  },
                },
              },
            });
            if (order.includes('prepared URL')) {
              await expect(scheduleOrdinary(systemPost)).rejects.toThrow(
                'already scheduled',
              );
            } else {
              await expect(scheduleOrdinary(systemPost)).resolves.toMatchObject(
                {
                  status: 'SCHEDULED',
                },
              );
            }
          } else {
            await expect(scheduleOrdinary()).rejects.toThrow('original photo');
          }
        } else if (order.startsWith('concurrent')) {
          const results = await Promise.allSettled([
            scheduleRich(),
            scheduleOrdinary(),
          ]);
          expect(results.map((result) => result.status).sort()).toEqual([
            'fulfilled',
            'rejected',
          ]);
        } else {
          const [first, second] =
            order === 'Rich first' || order === 'prepared URL second'
              ? [scheduleRich, scheduleOrdinary]
              : [scheduleOrdinary, scheduleRich];
          await first();
          await expect(second()).rejects.toThrow('already scheduled');
        }
        expect(
          await db.telegramManagedPost.count({
            where: { workspaceId, status: 'SCHEDULED', scheduledAt: at },
          }),
        ).toBe(systemKey && !order.includes('prepared URL') ? 2 : 1);
        if (order === 'Rich first') {
          await db.telegramManagedPost.update({
            where: { id: rich.id },
            data: { text: 'Edited caption' },
          });
          await expect(scheduleOrdinary()).resolves.toMatchObject({
            status: 'SCHEDULED',
          });
        }
      } finally {
        if (order === 'prepared URL in flight')
          await releaseManagedPostSchedule(db, ordinary.id);
        await db.telegramManagedPost.delete({ where: { id: ordinary.id } });
      }
    },
  );

  it('admits one concurrent schedule for identical posts and keeps an uncertain send fenced', async () => {
    const first = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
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
          admitManagedPostSchedule(tx, second, new Date(at.getTime() + 160)),
        ),
      ]);
      expect(attempts.map((item) => item.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const [winner] = await db.telegramManagedPostScheduleAdmission.findMany({
        where: { workspaceId },
      });
      const other = winner.postId === first.id ? second : first;
      await expect(
        db.$transaction((tx) => admitManagedPostSchedule(tx, other, at)),
      ).rejects.toThrow(/needs reconciliation/);

      await db.$transaction(async (tx) => {
        await tx.telegramManagedPost.update({
          where: { id: winner.postId },
          data: { status: 'SCHEDULED', scheduledAt: at },
        });
        await releaseManagedPostSchedule(tx, winner.postId);
      });
      await expect(
        db.$transaction((tx) => admitManagedPostSchedule(tx, other, at)),
      ).rejects.toThrow(/already scheduled/);
      const staleWinner = winner.postId === first.id ? first : second;
      await expect(
        db.$transaction((tx) => admitManagedPostSchedule(tx, staleWinner, at)),
      ).rejects.toThrow(/changed during scheduling/);
      await db.$transaction((tx) =>
        admitManagedPostSchedule(tx, other, new Date(at.getTime() + 1_000)),
      );
      expect(
        await db.telegramManagedPostScheduleAdmission.count({
          where: { workspaceId },
        }),
      ).toBe(1);
    } finally {
      await db.telegramManagedPostScheduleAdmission.deleteMany({
        where: { workspaceId },
      });
      await db.telegramManagedPost.delete({ where: { id: second.id } });
    }
  });

  it('rejects a copy while the failed original waits for a retry, not without one', async () => {
    const at = new Date('2090-04-13T09:18:22.000Z');
    const original = await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        status: 'FAILED',
        scheduledAt: at,
        deliveryNextAttemptAt: new Date(at.getTime() + 30_000),
      },
    });
    const copy = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: original.assignedMemberId,
        title: 'Copy of the waiting post',
        text: original.text,
      },
    });
    const admitCopy = () =>
      db.$transaction((tx) => admitManagedPostSchedule(tx, copy, at));
    try {
      await expect(admitCopy()).rejects.toThrow(/already scheduled/);
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: { deliveryNextAttemptAt: null },
      });
      await expect(admitCopy()).resolves.toBeUndefined();
    } finally {
      await db.telegramManagedPostScheduleAdmission.deleteMany({
        where: { workspaceId },
      });
      await db.telegramManagedPost.delete({ where: { id: copy.id } });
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

  it('retries the original rich payload after a renderer change', async () => {
    const oldPayload = {
      method: 'sendRichMessage',
      body: { rich_message: { html: '<p>old</p>' } },
    };
    const newPayload = {
      method: 'sendRichMessage',
      body: { rich_message: { html: '<p>new</p>' } },
    };
    const { ordinal, payloadHash: _hash, ...base } = input();
    await db.telegramManagedPostSendOperation.create({
      data: {
        ...base,
        ordinal,
        payloadHash: managedPostSendPayloadHash(oldPayload),
        status: 'READY',
      },
    });
    const newSend = jest.fn().mockResolvedValue({ message_id: 42 });
    const oldSend = jest.fn().mockResolvedValue({ message_id: 42 });
    await expect(
      journal.forPost(base)(
        ordinal,
        newPayload,
        newSend,
        (result) => [String((result as { message_id: number }).message_id)],
        { payload: oldPayload, call: oldSend },
      ),
    ).resolves.toEqual(['42']);
    expect(oldSend).toHaveBeenCalledTimes(1);
    expect(newSend).not.toHaveBeenCalled();
  });

  it('switches a refused sender only while holding the post delivery claim', async () => {
    await journal.begin(input());
    await journal.rejected(
      (
        await db.telegramManagedPostSendOperation.findFirstOrThrow({
          where: { postId },
        })
      ).id,
      { errorCode: 401, message: 'Unauthorized' },
    );
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        status: 'PUBLISHING',
        deliveryClaimOwner: 'owner',
        deliveryClaimExpiresAt: new Date(Date.now() + 30_000),
      },
    });
    const next = { ...input(), sourceId: 'backup-bot' };
    await expect(journal.switchRefusedSource(next)).rejects.toThrow();
    await managedPostDeliveryContext.run(
      { postId, owner: 'owner', signal: new AbortController().signal },
      () => journal.switchRefusedSource(next),
    );
    const row = await db.telegramManagedPostSendOperation.findFirstOrThrow({
      where: { postId },
    });
    expect(row).toMatchObject({ status: 'READY', sourceId: 'backup-bot' });
  });

  it('rejects unknown journal statuses in the migrated database', async () => {
    await journal.begin(input());
    await expect(
      db.telegramManagedPostSendOperation.updateMany({
        where: { postId },
        data: { status: 'INVALID_STATUS' },
      }),
    ).rejects.toThrow();
    expect(
      await db.telegramManagedPostSendOperation.findFirstOrThrow({
        where: { postId },
      }),
    ).toMatchObject({ status: 'STARTED' });
  });

  it('does not switch an uncertain, accepted or content-blocked operation', async () => {
    for (const status of ['STARTED', 'UNKNOWN', 'ACKED', 'BLOCKED']) {
      await db.telegramManagedPostSendOperation.deleteMany({
        where: { postId },
      });
      await journal.begin(input());
      await db.telegramManagedPostSendOperation.updateMany({
        where: { postId },
        data: { status },
      });
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: {
          status: 'PUBLISHING',
          deliveryClaimOwner: 'owner',
          deliveryClaimExpiresAt: new Date(Date.now() + 30_000),
        },
      });
      await expect(
        managedPostDeliveryContext.run(
          { postId, owner: 'owner', signal: new AbortController().signal },
          () =>
            journal.switchRefusedSource({ ...input(), sourceId: 'backup-bot' }),
        ),
      ).rejects.toThrow();
      expect(
        await db.telegramManagedPostSendOperation.findFirstOrThrow({
          where: { postId },
        }),
      ).toMatchObject({ status, sourceId: input().sourceId });
    }
  });

  it('does not switch after the delivery claim expires', async () => {
    await journal.begin(input());
    await journal.rejected(
      (
        await db.telegramManagedPostSendOperation.findFirstOrThrow({
          where: { postId },
        })
      ).id,
      { errorCode: 401 },
    );
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        status: 'PUBLISHING',
        deliveryClaimOwner: 'owner',
        deliveryClaimExpiresAt: new Date(Date.now() - 1),
      },
    });
    await expect(
      managedPostDeliveryContext.run(
        { postId, owner: 'owner', signal: new AbortController().signal },
        () =>
          journal.switchRefusedSource({ ...input(), sourceId: 'backup-bot' }),
      ),
    ).rejects.toThrow();
    expect(
      await db.telegramManagedPostSendOperation.findFirstOrThrow({
        where: { postId },
      }),
    ).toMatchObject({ status: 'SENDER_REFUSED', sourceId: input().sourceId });
  });

  it('lets only one concurrent sender switch win', async () => {
    await journal.begin(input());
    await journal.rejected(
      (
        await db.telegramManagedPostSendOperation.findFirstOrThrow({
          where: { postId },
        })
      ).id,
      { errorCode: 401 },
    );
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        status: 'PUBLISHING',
        deliveryClaimOwner: 'owner',
        deliveryClaimExpiresAt: new Date(Date.now() + 30_000),
      },
    });
    const results = await managedPostDeliveryContext.run(
      { postId, owner: 'owner', signal: new AbortController().signal },
      () =>
        Promise.allSettled([
          journal.switchRefusedSource({ ...input(), sourceId: 'backup-a' }),
          secondJournal.switchRefusedSource({
            ...input(),
            sourceId: 'backup-b',
          }),
        ]),
    );
    expect(results.map((result) => result.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(
      await db.telegramManagedPostSendOperation.findFirstOrThrow({
        where: { postId },
      }),
    ).toMatchObject({ status: 'READY' });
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

  it('keeps PUBLISHED when a parallel call for the same post fails late', async () => {
    const marker = `ZZ-359-20261222-${randomUUID()}`;
    console.log('R359 fixture', { marker, workspaceId, userId, postId });
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { text: marker },
    });
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { telegramChatId: '-100123' },
    });
    const remote = jest.fn().mockResolvedValue({ message_id: 1004 });
    let fail!: (error: Error) => void;
    const gate = new Promise<string>((_, reject) => {
      fail = reject;
    });
    // The second call reads the post before the first one publishes it.
    const resolveLate = jest.fn(() => gate);
    const late = publisherWith(remote, resolveLate).publishManagedPost(
      workspaceId,
      channelId,
      postId,
    );
    const lateFailure = expect(late).rejects.toThrow('late failure');
    await eventually(() => {
      expect(resolveLate).toHaveBeenCalled();
      return Promise.resolve();
    });

    await publisherWith(remote, () =>
      Promise.resolve(marker),
    ).publishManagedPost(workspaceId, channelId, postId);
    fail(new Error('late failure'));
    await lateFailure;

    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).resolves.toMatchObject({
      status: 'PUBLISHED',
      lastError: null,
      telegramMessageIds: ['1004'],
    });
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it('fences two dispatcher instances so exactly one publishes a post', async () => {
    const marker = `ZZ-359-20261222-${randomUUID()}`;
    console.log('R359 fixture', {
      marker,
      workspaceId,
      userId,
      channelId,
      postId,
    });
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { text: marker },
    });
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { telegramChatId: '-100123' },
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let completed = false;
    const remote = jest.fn(async () => {
      await gate;
      return { message_id: 1003 };
    });
    const actualPublisher = publisherWith(remote, () =>
      Promise.resolve(marker),
    );
    const publisher = {
      publishManagedPost: jest.fn(
        async (
          ...args: Parameters<typeof actualPublisher.publishManagedPost>
        ) => {
          const result = await actualPublisher.publishManagedPost(...args);
          completed = true;
          return result;
        },
      ),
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
    const deleteScheduledPost = jest.fn(async () => {
      throw new Error('lost acknowledgement');
    });
    const getScheduledHistory = jest.fn(async () => [
      {
        id: '812',
        date: scheduleAt.toISOString(),
        hasMedia: false,
        text: post.text,
      },
    ]);
    const service = (client: PrismaClient) =>
      new TelegramManagedPostPublicationService(
        client as never,
        { deleteScheduledPost, getScheduledHistory } as never,
        {} as never,
        {} as never,
        {
          connectedAccount: async () => ({ id: 'pinned-sender' }),
          mtprotoChannelReference: () => ({ telegramChatId }),
          accountCredentials: () => ({}),
        } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
    const results = await Promise.allSettled([
      service(db).cancelScheduledManagedPost(workspaceId, post),
      service(secondDb).cancelScheduledManagedPost(workspaceId, post),
    ]);
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(deleteScheduledPost).toHaveBeenCalledTimes(1);
    expect(getScheduledHistory).toHaveBeenCalledTimes(1);
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({
      status: 'SCHEDULED',
      deliveryClaimOwner: expect.stringMatching(/^native-cancel:/),
      deliveryClaimExpiresAt: new Date('9999-12-31T00:00:00Z'),
      telegramScheduledMessageIds: ['812'],
    });
  });

  it('protects a held claim when group publish cannot cancel the old schedule', async () => {
    const post = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    const group = await db.postGroup.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        title: 'Test group',
        createdByMemberId: post.assignedMemberId,
      },
    });
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        groupId: group.id,
        telegramScheduledMessageIds: ['812'],
        deliveryClaimOwner: 'other-worker',
        deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    const publish = jest.fn();
    const service = new TelegramManagedPostGroupBulkService(
      db as never,
      { workspace: async () => workspaceId } as never,
      { normalizePostGroupNumbering: async () => {} } as never,
      {
        cancelScheduledManagedPost: async () => {
          throw new Error('claim held');
        },
        publishManagedPost: publish,
      } as never,
      {} as never,
    );
    const outcome = await service.publishPostGroup(userId, group.id, {});
    expect(outcome.results[0]).toMatchObject({
      action: 'FAILED',
      newStatus: 'SCHEDULED',
    });
    expect(publish).not.toHaveBeenCalled();
    expect(
      await secondDb.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
      }),
    ).toMatchObject({
      status: 'SCHEDULED',
      deliveryClaimOwner: 'other-worker',
      telegramScheduledMessageIds: ['812'],
    });
    await db.postGroup.delete({ where: { id: group.id } });
  });

  it.each(['normal', 'active', 'recover', 'rich'] as const)(
    'preserves a single Bot API deadline after cancellation (%s)',
    expectBotDeliveryAfterAck,
  );

  async function expectBotDeliveryAfterAck(
    scenario: 'normal' | 'active' | 'recover' | 'rich',
  ) {
    const rich = scenario === 'rich';
    const originalText = rich ? 'Ж'.repeat(2048) : 'Integration fixture only';
    const preparedCaption = rich ? originalText : 'Prepared caption';
    const preparedPhoto = {
      url: 'https://example.invalid/prepared.jpg',
      kind: 'PHOTO',
    };
    const richPlan = {
      publishMode: 'RICH_MESSAGE' as const,
      imageUrls: [preparedPhoto.url],
      mediaItems: [preparedPhoto],
    };
    const scheduledAt = new Date(Date.now() + 300_000);
    const telegramChatId = '700000001';
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { telegramChatId },
    });
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        scheduleMode: 'TELEGRAM_NATIVE',
        scheduledAt,
        sourceType: 'MTPROTO',
        sourceId: 'original',
        telegramScheduledMessageIds: ['812'],
        telegramRemoteStatus: 'SCHEDULED',
        text: originalText,
        ...(rich && {
          imageUrls: ['https://example.invalid/original.jpg'],
          captionLengthMaxUsed: 4096,
          publishMode: 'MEDIA_WITH_CAPTION',
        }),
      },
    });
    let remoteAcknowledged = false;
    const conversionDb = db.$extends({
      query: {
        telegramManagedPost: {
          async updateMany({ args, query }) {
            const result = await query(args);
            if (remoteAcknowledged)
              throw new Error('Interrupted after ACK commit');
            return result;
          },
        },
      },
    });
    let permissionRejected = scenario === 'recover' || rich;
    let markDispatched!: () => void;
    let releaseReply!: () => void;
    const dispatched = new Promise<void>((resolve) => {
      markDispatched = resolve;
    });
    const reply = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    const scheduledQueue = () => [
      {
        id: '812',
        date: scheduledAt.toISOString(),
        hasMedia: rich,
        text: originalText,
        cancellationIdentity: 'verified-original-message',
      },
    ];
    const nativeDelete = jest.fn(
      async ({
        beforeDelete,
        verifyBeforeDelete,
      }: {
        beforeDelete: () => Promise<void>;
        verifyBeforeDelete?: (queue: ReturnType<typeof scheduledQueue>) => void;
      }) => {
        await beforeDelete();
        verifyBeforeDelete?.(scheduledQueue());
        expect(
          await secondDb.telegramManagedPost.findUniqueOrThrow({
            where: { id: postId },
          }),
        ).toMatchObject({
          text: originalText,
          scheduleMode: 'TELEGRAM_NATIVE',
          deliveryClaimOwner: expect.stringMatching(/^native-cancel:/),
          botApiConversionIntent: {
            sourceId: 'bot',
            text: preparedCaption,
            ...(rich && richPlan),
          },
        });
        if (permissionRejected) {
          permissionRejected = false;
          throw new ScheduledCancellationRejected();
        }
        if (scenario === 'active' && nativeDelete.mock.calls.length === 1) {
          markDispatched();
          await reply;
        }
        remoteAcknowledged = true;
      },
    );
    const prepareRichPhoto = jest.fn().mockResolvedValue({
      imageUrls: richPlan.imageUrls,
      mediaItems: richPlan.mediaItems,
    });
    const client = (prisma: unknown) => {
      const conversion = createTelegramChannelsTestHarness(
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
        {
          deleteScheduledPost: nativeDelete,
          getScheduledHistory: async () => scheduledQueue(),
        } as never,
        {
          sourcesForChannel: async () => [
            {
              sourceType: 'BOT',
              sourceId: 'bot',
              permissions: { canPostMessages: true },
            },
          ],
        } as never,
        {} as never,
      );
      conversion['workspace'] = jest.fn().mockResolvedValue(workspaceId);
      conversion['connectedAccount'] = jest
        .fn()
        .mockResolvedValue({ id: 'original' });
      conversion['accountCredentials'] = jest.fn().mockReturnValue({});
      conversion['isProductionDeliveryRuntime'] = jest
        .fn()
        .mockReturnValue(true);
      conversion['checkBotPublishingAccess'] = jest
        .fn()
        .mockResolvedValue(true);
      conversion['createManagedPostRevision'] = jest.fn();
      conversion['telegramManagedPostMediaStorageService'].prepareRichPhoto =
        prepareRichPhoto;
      return conversion;
    };
    const conversion = client(conversionDb);

    const convert = () =>
      conversion.updateManagedPost(userId, channelId, postId, {
        convertNativeScheduleToBotApi: true,
        text: preparedCaption,
      });
    const recover = () =>
      client(secondDb).updateManagedPost(userId, channelId, postId, {
        recoverNativeScheduleToBotApi: true,
      });
    if (scenario === 'active') {
      const first = expect(convert()).rejects.toThrow(
        'Interrupted after ACK commit',
      );
      try {
        await Promise.race([dispatched, first]);
        await expect(recover()).rejects.toMatchObject({ status: 409 });
        expect(nativeDelete).toHaveBeenCalledTimes(1);
      } finally {
        releaseReply();
        await first;
      }
    } else if (scenario === 'recover' || rich) {
      await expect(convert()).rejects.toThrow(
        'Telegram rejected scheduled deletion',
      );
      await expect(convert()).rejects.toMatchObject({ status: 409 });
      await expect(recover()).resolves.toMatchObject({ scheduleMode: 'LOCAL' });
      expect(nativeDelete).toHaveBeenCalledTimes(2);
      expect(prepareRichPhoto).toHaveBeenCalledTimes(rich ? 1 : 0);
    } else {
      await expect(convert()).rejects.toThrow('Interrupted after ACK commit');
      expect(nativeDelete).toHaveBeenCalledTimes(1);
    }

    const dispatch = jest.fn().mockResolvedValue(true);
    const restartedWorker = new TelegramManagedPostReconciliationService(
      secondDb as never,
      {} as never,
      {} as never,
      {} as never,
      { isProductionDeliveryRuntime: () => true } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { dispatch } as never,
    );
    jest.useFakeTimers({
      now: scheduledAt,
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
    });
    try {
      await expect(
        restartedWorker.publishDueLocallyScheduledManagedPosts(),
      ).resolves.toEqual({ considered: 1, published: 1, failed: 0 });
    } finally {
      jest.useRealTimers();
    }
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
      id: postId,
      workspaceId,
      telegramChannelId: channelId,
    });
    expect(
      await secondDb.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
      }),
    ).toMatchObject({
      text: preparedCaption,
      ...(rich && richPlan),
      scheduledAt,
      sourceType: 'BOT',
      sourceId: 'bot',
      botOnlySchedule: true,
      telegramScheduledMessageIds: [],
      deliveryClaimOwner: null,
      botApiConversionIntent: null,
    });
  }

  async function checkContentSlotContention(
    transport: 'exact' | 'LOCAL' | 'NATIVE',
    ordinaryWins: boolean,
    protectedAd = false,
    bulkMove?: 'swap' | 'shift',
  ) {
    const scheduledAt = new Date(
      Date.UTC(new Date().getUTCFullYear() + 1, 0, 10, 7, 10),
    );
    await db.workspace.update({
      where: { id: workspaceId },
      data: { timezone: 'Europe/Kyiv' },
    });
    const calendar = await db.telegramPublicationSchedule.create({
      data: {
        workspaceId,
        name: 'Editorial fixture',
        channelAssignments: { create: { workspaceId, channelId } },
        slots: {
          create: ['09:10', '10:10', '11:10'].map((time) => ({
            title: time,
            time,
            kind: 'CONTENT',
          })),
        },
      },
      include: { slots: true },
    });
    const slot = (time: string) =>
      calendar.slots.find((entry) => entry.time === time)!.id;
    const publicationSlotId = slot('09:10');
    const draft = await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        status: 'DRAFT',
        scheduledAt: null,
        scheduleMode: null,
        text: 'Reviewed footer',
      },
    });
    const other = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: draft.assignedMemberId,
        title: 'Other draft',
        text: 'Old footer',
      },
    });
    const mtproto = {
      publishPost: jest.fn(),
      deleteScheduledPost: jest.fn(),
    };
    const nativeAdmitted = jest.fn();
    const connectedAccount = jest.fn().mockResolvedValue({});
    const remoteSend = jest.fn().mockResolvedValue({ message_id: 1005 });
    const sourcesForChannel = jest.fn();
    const botTokenForSource = jest.fn().mockResolvedValue('fixture');
    const accountSource = {
      sourceType: 'MTPROTO',
      sourceId: 'account',
      permissions: { canPostMessages: true, canDeleteMessages: true },
    };
    const botSource = {
      sourceType: 'BOT',
      sourceId: 'bot',
      permissions: { canPostMessages: true },
    };
    sourcesForChannel.mockResolvedValue([accountSource, botSource]);
    const setup = (
      client: PrismaClient,
      sendJournal: TelegramManagedPostSendJournalService,
    ) => {
      const publisher = new TelegramManagedPostPublisherService(
        client as never,
        sendJournal,
        mtproto as never,
        { sourcesForChannel } as never,
        { call: remoteSend } as never,
        {
          mtprotoChannelReference: () => ({ telegramChatId: '700000001' }),
          isProductionDeliveryRuntime: () => true,
          botChatId: () => '700000001',
          isCapabilityStale: () => false,
          connectedAccount,
          accountCredentials: () => ({}),
          botTokenForSource,
          telegramMessageUrlsForPost: () => [],
          refreshSystemBotPublishingAccess: jest.fn(),
        } as never,
        new TelegramManagedPostPresentationService(
          new TelegramManagedPostIdentityService(client as never),
        ),
        new TelegramManagedPostRevisionStore(client as never),
        { normalizePostGroupNumbering: jest.fn() } as never,
        {
          persistMediaUrls: () => ({ imageUrls: [], mediaItems: [] }),
        } as never,
        { restoreCustomEmojiAfterBotDelivery: jest.fn() } as never,
        new TelegramManagedPostNativeRecoveryStore(client as never),
      );
      const publication = new TelegramManagedPostPublicationService(
        client as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { workspace: () => Promise.resolve(workspaceId) } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        publisher,
      );
      return { publisher, publication };
    };
    const first = setup(db, journal);
    const second = setup(secondDb, secondJournal);
    const options = {
      scheduledAt: scheduledAt.toISOString(),
      publicationSlotId,
      botOnly: true,
      expectedUpdatedAt: draft.updatedAt.toISOString(),
    };
    const schedule = (
      service = first.publication,
      post = draft,
      overrides: Partial<typeof options> = {},
    ) =>
      service.scheduleManagedPost(userId, channelId, post.id, {
        ...options,
        expectedUpdatedAt: post.updatedAt.toISOString(),
        ...overrides,
      });

    if (bulkMove) {
      sourcesForChannel.mockResolvedValue(
        transport === 'LOCAL' ? [botSource] : [accountSource],
      );
      let messageId = 1006;
      mtproto.publishPost.mockImplementation(
        async ({ beforeSend, replacement }) => {
          await beforeSend();
          if (replacement) {
            await replacement.beforeChange();
            await replacement.afterCancel();
          }
          return [String(messageId++)];
        },
      );
      const ten = new Date(+scheduledAt + 3_600_000).toISOString();
      const last =
        bulkMove === 'swap'
          ? scheduledAt.toISOString()
          : new Date(+scheduledAt + 7_200_000).toISOString();
      const support = {
        workspace: () => Promise.resolve(workspaceId),
        invalidateTelegramChannelReadCache: jest.fn(),
      };
      const bulk = new TelegramManagedPostBulkService(
        db as never,
        { info: jest.fn(), warn: jest.fn() } as never,
        support as never,
        {} as never,
        { findOne: jest.fn() } as never,
        {} as never,
        first.publication,
      );
      await schedule(first.publication, draft, { botOnly: false });
      await schedule(first.publication, other, {
        botOnly: false,
        scheduledAt: ten,
        publicationSlotId: slot('10:10'),
      });
      const result = await bulk.scheduleManagedPostsBatch(userId, channelId, {
        items: [
          { postId: draft.id, scheduledAt: ten },
          { postId: other.id, scheduledAt: last },
        ],
      });
      expect(result.results).toMatchObject([
        { success: true },
        { success: true },
      ]);
      const rows = await db.telegramManagedPost.findMany({
        where: { workspaceId },
        select: { id: true, scheduledAt: true, scheduleMode: true },
      });
      const scheduleMode = transport === 'LOCAL' ? 'LOCAL' : 'TELEGRAM_NATIVE';
      expect(rows).toEqual(
        expect.arrayContaining([
          { id: draft.id, scheduledAt: new Date(ten), scheduleMode },
          { id: other.id, scheduledAt: new Date(last), scheduleMode },
        ]),
      );
      if (transport === 'NATIVE')
        expect(mtproto.publishPost).toHaveBeenCalledTimes(4);
      return;
    }

    if (transport !== 'exact') {
      if (protectedAd) {
        await db.telegramManagedPost.update({
          where: { id: other.id },
          data: {
            group: {
              create: {
                workspaceId,
                telegramChannelId: channelId,
                createdByMemberId: other.assignedMemberId,
                title: 'Protected ad fixture',
                isSystem: true,
                systemKey: ADVERTISE_SYSTEM_GROUP_KEY,
              },
            },
          },
        });
      }
      sourcesForChannel.mockResolvedValue(
        transport === 'LOCAL' ? [botSource] : [accountSource, botSource],
      );
      let reached!: () => void;
      let release!: () => void;
      const paused = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const pause = async () => {
        reached();
        await resume;
      };
      mtproto.publishPost.mockImplementation(async ({ beforeSend }) => {
        await beforeSend();
        nativeAdmitted();
        if (ordinaryWins) await pause();
        return ['1006'];
      });
      const ordinary = () =>
        schedule(second.publication, other, { botOnly: false });
      if (transport === 'NATIVE' && !ordinaryWins) {
        connectedAccount.mockImplementationOnce(async () => {
          await pause();
          return {};
        });
      } else if (transport !== 'NATIVE') {
        botTokenForSource.mockImplementationOnce(async () => {
          await pause();
          return 'fixture';
        });
      }
      const firstRequest =
        transport === 'NATIVE' || !ordinaryWins ? ordinary() : schedule();
      const secondRequest =
        transport === 'NATIVE' || !ordinaryWins ? schedule : ordinary;
      const firstOutcome = firstRequest.then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
      try {
        await Promise.race([
          paused,
          firstOutcome.then(() => {
            throw new Error('Request completed before the admission pause');
          }),
        ]);
        if (transport === 'NATIVE' && ordinaryWins) {
          expect(nativeAdmitted).toHaveBeenCalledTimes(1);
          await expect(
            db.telegramManagedPostScheduleAdmission.findUnique({
              where: { postId: other.id },
            }),
          ).resolves.toMatchObject({ scheduledAt });
          await expect(secondRequest()).rejects.toThrow('already in progress');
        } else {
          await expect(secondRequest()).resolves.toMatchObject({
            id: ordinaryWins ? other.id : draft.id,
            status: 'SCHEDULED',
          });
        }
      } finally {
        release();
        await firstOutcome;
      }
      if (protectedAd || (transport === 'NATIVE' && ordinaryWins)) {
        expect(await firstOutcome).toMatchObject({
          result: { id: other.id, scheduleMode: 'TELEGRAM_NATIVE' },
        });
      } else {
        expect(await firstOutcome).toMatchObject({
          error: expect.objectContaining({
            message: expect.stringContaining('already used'),
          }),
        });
        expect(nativeAdmitted).not.toHaveBeenCalled();
        await expect(
          db.telegramManagedPost.findUnique({
            where: { id: ordinaryWins ? draft.id : other.id },
          }),
        ).resolves.toMatchObject({
          status: 'DRAFT',
          scheduledAt: null,
          lastError: null,
        });
      }
      const scheduledIds = protectedAd
        ? [{ id: other.id }, { id: draft.id }]
        : [{ id: ordinaryWins ? other.id : draft.id }];
      const scheduled = await db.telegramManagedPost.findMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          scheduledAt,
          status: 'SCHEDULED',
        },
        select: { id: true },
      });
      expect(scheduled).toHaveLength(scheduledIds.length);
      expect(scheduled).toEqual(expect.arrayContaining(scheduledIds));
      return;
    }

    await expect(
      schedule(first.publication, draft, {
        expectedUpdatedAt: '2025-01-01T00:00:00Z',
      }),
    ).rejects.toThrow('post changed');
    await expect(
      schedule(first.publication, draft, {
        scheduledAt: new Date(+scheduledAt + 1000).toISOString(),
      }),
    ).rejects.toThrow('does not match');
    await db.telegramPublicationScheduleSlot.update({
      where: { id: publicationSlotId },
      data: { kind: 'AD' },
    });
    await expect(schedule()).rejects.toThrow('does not match');
    await db.telegramPublicationScheduleSlot.update({
      where: { id: publicationSlotId },
      data: { kind: 'CONTENT' },
    });
    const native = await db.telegramManagedPost.update({
      where: { id: other.id },
      data: {
        telegramScheduledMessageIds: ['42'],
        scheduleMode: 'TELEGRAM_NATIVE',
      },
    });
    await expect(schedule(second.publication, native)).rejects.toThrow(
      'Post or channel not found',
    );
    const candidate = await db.telegramManagedPost.update({
      where: { id: other.id },
      data: { telegramScheduledMessageIds: [], scheduleMode: null },
    });
    sourcesForChannel.mockResolvedValue([
      accountSource,
      { ...botSource, permissions: { canPostMessages: false } },
    ]);
    await expect(schedule()).rejects.toThrow('posting permission');
    sourcesForChannel.mockResolvedValue([accountSource, botSource]);

    botTokenForSource.mockImplementationOnce(async () => {
      await secondDb.telegramManagedPost.update({
        where: { id: other.id },
        data: {
          text: 'Changed after review',
          updatedAt: new Date(+candidate.updatedAt + 1000),
        },
      });
      return 'fixture';
    });
    await expect(schedule(first.publication, candidate)).rejects.toThrow(
      'post changed',
    );
    const updatedCandidate = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: other.id },
    });

    // Pause the competing request after it sees the vacancy so it has to
    // defer to the occupancy check in the transaction.
    let reachedBotCheck!: () => void;
    let resumeBotCheck!: () => void;
    const checkedVacancy = new Promise<void>((resolve) => {
      reachedBotCheck = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      resumeBotCheck = resolve;
    });
    botTokenForSource.mockImplementationOnce(async () => {
      reachedBotCheck();
      await resume;
      return 'fixture';
    });
    const competing = expect(
      schedule(second.publication, updatedCandidate),
    ).rejects.toThrow('already used');
    try {
      await Promise.race([checkedVacancy, competing]);
      await expect(schedule()).resolves.toMatchObject({
        id: draft.id,
        text: draft.text,
        scheduleMode: 'LOCAL',
        sourceType: 'BOT',
        botOnlySchedule: true,
        scheduledAt,
        publicationSlotId,
      });
    } finally {
      resumeBotCheck();
      await competing;
    }
    await expect(
      db.telegramManagedPost.findUnique({ where: { id: other.id } }),
    ).resolves.toMatchObject({
      status: 'DRAFT',
      publicationSlotId: null,
      updatedAt: updatedCandidate.updatedAt,
    });
    await expect(
      db.telegramManagedPostRevision.findMany({
        where: { workspaceId },
        select: { telegramManagedPostId: true, reason: true },
      }),
    ).resolves.toEqual([
      { telegramManagedPostId: draft.id, reason: 'before_schedule' },
    ]);
    expect(remoteSend).not.toHaveBeenCalled();
    const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
      secondDb as never,
      second.publisher as never,
      secondJournal,
      {} as never,
    );
    const worker = new TelegramManagedPostReconciliationService(
      secondDb as never,
      {} as never,
      {} as never,
      {} as never,
      { isProductionDeliveryRuntime: () => true } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      dispatcher,
    );
    await expect(
      worker.publishDueLocallyScheduledManagedPosts(),
    ).resolves.toMatchObject({ considered: 0 });
    jest.useFakeTimers({
      now: scheduledAt,
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
    });
    try {
      await expect(
        worker.publishDueLocallyScheduledManagedPosts(),
      ).resolves.toMatchObject({ considered: 1, published: 1 });
      await eventually(async () => {
        const row = await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
          select: { status: true, lastError: true, deliveryClaimOwner: true },
        });
        expect(row).toEqual({
          status: 'PUBLISHED',
          lastError: null,
          deliveryClaimOwner: null,
        });
        expect(
          await db.telegramManagedPostSendOperation.findMany({
            where: { postId },
          }),
        ).toEqual([
          expect.objectContaining({ sourceType: 'BOT', status: 'ACKED' }),
        ]);
      });
      await worker.publishDueLocallyScheduledManagedPosts();
      expect(remoteSend).toHaveBeenCalledTimes(1);
      expect(remoteSend).toHaveBeenCalledWith(
        expect.any(String),
        'sendMessage',
        expect.objectContaining({ text: draft.text }),
      );
      expect(mtproto.publishPost).not.toHaveBeenCalled();
      expect(mtproto.deleteScheduledPost).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  }

  it.each([
    ['exact publishes at the deadline', 'exact', false, false],
    ['exact admits before ordinary LOCAL', 'LOCAL', false, false],
    ['ordinary LOCAL admits before exact', 'LOCAL', true, false],
    ['exact admits before ordinary native', 'NATIVE', false, false],
    ['ordinary native admits before exact', 'NATIVE', true, false],
    ['a protected ad proceeds after exact admission', 'NATIVE', false, true],
  ] as const)(
    'handles slot contention when %s',
    (_scenario, transport, ordinaryWins, protectedAd) =>
      checkContentSlotContention(transport, ordinaryWins, protectedAd),
  );

  it.each([
    ['LOCAL', 'swap'],
    ['LOCAL', 'shift'],
    ['NATIVE', 'swap'],
    ['NATIVE', 'shift'],
  ] as const)(
    'supports bulk %s %s with stored CONTENT slots',
    (transport, bulkMove) =>
      checkContentSlotContention(transport, false, false, bulkMove),
  );

  const richOutcomes = ['accepted', 'rejected', 'ready draft'] as const;
  it.each(richOutcomes)('Rich Message restart (%s)', async (outcome) => {
    const accepted = outcome !== 'rejected';
    const fromDraft = outcome === 'ready draft';
    const status = accepted ? 'PUBLISHED' : 'FAILED';
    const journalStatus = accepted ? 'ACKED' : 'BLOCKED';
    const messageIds = accepted ? ['1004'] : [];
    const scheduledAt = new Date(Date.now() + 300_000);
    const originalPhoto = 'https://example.com/photo.jpg';
    const photo = 'https://storage.example.com/telegram/photo.jpg';
    const mediaItems = [{ kind: 'PHOTO', url: photo }];
    const plainCaption = 'Ж'.repeat(fromDraft ? 4097 : 4096);
    const caption = `**${plainCaption}**`;
    const schedule = await db.telegramPublicationSchedule.create({
      data: {
        workspaceId,
        name: 'Test schedule',
        slots: {
          create: { title: 'Test slot', time: '10:00', kind: 'CONTENT' },
        },
      },
      include: { slots: true },
    });
    const publicationSlotId = schedule.slots[0].id;
    const sourceAccess = {
      sourcesForChannel: () =>
        Promise.resolve([
          {
            sourceType: 'BOT',
            sourceId: 'bot',
            permissions: { canPostMessages: true },
          },
        ]),
    };
    const telegramChatId = '700000001';
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { telegramChatId },
    });
    if (!fromDraft) {
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: {
          scheduleMode: 'TELEGRAM_NATIVE',
          scheduledAt,
          publicationSlotId,
          text: plainCaption,
          mediaItems: [{ kind: 'PHOTO', url: originalPhoto }],
          imageUrls: [originalPhoto],
          publishMode: 'MEDIA_WITH_CAPTION',
          captionLengthMaxUsed: 4096,
          sourceType: 'MTPROTO',
          sourceId: 'original',
          telegramScheduledMessageIds: ['812'],
          telegramRemoteStatus: 'SCHEDULED',
        },
      });
      let remoteAcknowledged = false;
      const conversionDb = db.$extends({
        query: {
          telegramManagedPost: {
            async updateMany({ args, query }) {
              const result = await query(args);
              if (remoteAcknowledged)
                throw new Error('Interrupted after ACK commit');
              return result;
            },
          },
        },
      });
      const nativeDelete = jest.fn(
        async ({ beforeDelete }: { beforeDelete: () => Promise<void> }) => {
          await beforeDelete();
          const pendingPost =
            await secondDb.telegramManagedPost.findUniqueOrThrow({
              where: { id: postId },
            });
          expect(pendingPost.deliveryClaimOwner).toMatch(/^native-cancel:/);
          expect(pendingPost).toMatchObject({
            text: plainCaption,
            scheduleMode: 'TELEGRAM_NATIVE',
            botApiConversionIntent: {
              sourceId: 'bot',
              text: caption,
              publishMode: 'RICH_MESSAGE',
              mediaItems,
              imageUrls: [photo],
            },
          });
          remoteAcknowledged = true;
        },
      );
      const conversion = createTelegramChannelsTestHarness(
        conversionDb as never,
        {} as never,
        {} as never,
        {} as never,
        {
          deleteScheduledPost: nativeDelete,
          getScheduledHistory: () =>
            Promise.resolve([
              {
                id: '812',
                date: scheduledAt.toISOString(),
                hasMedia: true,
                text: plainCaption,
                cancellationIdentity: 'verified-original-message',
              },
            ]),
        } as never,
        sourceAccess as never,
        {} as never,
      );
      conversion['workspace'] = jest.fn().mockResolvedValue(workspaceId);
      conversion['connectedAccount'] = jest
        .fn()
        .mockResolvedValue({ id: 'original' });
      conversion['accountCredentials'] = jest.fn().mockReturnValue({});
      conversion['isProductionDeliveryRuntime'] = jest
        .fn()
        .mockReturnValue(true);
      conversion['checkBotPublishingAccess'] = jest
        .fn()
        .mockResolvedValue(true);
      conversion['createManagedPostRevision'] = jest.fn();
      conversion['telegramManagedPostMediaStorageService'].prepareRichPhoto =
        jest.fn().mockResolvedValue({
          imageUrls: [photo],
          mediaItems,
        });

      await expect(
        conversion.updateManagedPost(userId, channelId, postId, {
          convertNativeScheduleToBotApi: true,
          text: caption,
        }),
      ).rejects.toThrow('Interrupted after ACK commit');
      expect(nativeDelete).toHaveBeenCalledTimes(1);
    }
    const remoteSend = jest.fn(async () => {
      const publishingPost = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
      });
      expect(publishingPost.deliveryClaimOwner).toBeTruthy();
      expect(publishingPost).toMatchObject({
        status: 'PUBLISHING',
        scheduledAt,
      });
      if (!accepted) {
        throw new TelegramBotApiError(
          'Bad Request: rich message rejected',
          'PERMANENT',
          {
            errorCode: 400,
            explicitRejected: true,
          },
        );
      }
      return { message_id: 1004 };
    });
    const publisher = new TelegramManagedPostPublisherService(
      secondDb as never,
      secondJournal,
      {} as never,
      sourceAccess as never,
      { call: remoteSend } as never,
      {
        mtprotoChannelReference: () => ({ telegramChatId }),
        isProductionDeliveryRuntime: () => true,
        botChatId: () => telegramChatId,
        botTokenForSource: () => Promise.resolve('test-only'),
        isCapabilityStale: () => false,
        telegramMessageUrlsForPost: () => [],
      } as never,
      new TelegramManagedPostPresentationService(
        new TelegramManagedPostIdentityService(secondDb as never),
      ),
      { createManagedPostRevision: () => Promise.resolve() } as never,
      {} as never,
      {
        prepareRichPhoto: jest.fn().mockResolvedValue({
          imageUrls: [photo],
          mediaItems,
        }),
        persistMediaUrls: () => ({ imageUrls: [photo], mediaItems }),
      } as never,
      {
        restoreCustomEmojiAfterBotDelivery: () => Promise.resolve(),
      } as never,
      {} as never,
    );
    if (fromDraft) {
      // Legacy ready drafts lack review and publication metadata and may only have imageUrls.
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: {
          status: 'DRAFT',
          origin: 'SYSTEM',
          scheduledAt: null,
          scheduleMode: null,
          text: caption,
          imageUrls: [originalPhoto],
          createdAt: new Date('2025-01-01'),
        },
      });
      await publisher.publishManagedPost(
        workspaceId,
        channelId,
        postId,
        scheduledAt,
        'CAPTION_THEN_TEXT',
        userId,
        false,
        undefined,
        { publicationSlotId },
      );
      const editor = postEditor(db);
      const mediaStorage = editor['telegramManagedPostMediaStorageService'];
      const mediaNormalizer = new TelegramManagedPostMediaStorageService(
        {} as never,
      );
      mediaStorage.persistMediaUrls =
        mediaNormalizer.persistMediaUrls.bind(mediaNormalizer);
      mediaStorage.prepareRichPhoto = jest
        .fn()
        .mockResolvedValue({ imageUrls: [photo], mediaItems });
      await expect(
        editor.updateManagedPost(userId, channelId, postId, {
          text: 'a'.repeat(32_769),
        }),
      ).rejects.toThrow('Rich Message formatting limits');
      const replacement = 'https://example.com/replacement.jpg';
      await expect(
        editor.updateManagedPost(userId, channelId, postId, {
          imageUrls: [replacement],
        }),
      ).resolves.toMatchObject({
        publishMode: 'RICH_MESSAGE',
        imageUrls: [photo],
        richSchedulePhotoIdentity: {
          originalUrl: replacement,
          preparedUrl: photo,
        },
      });
      expect(remoteSend).not.toHaveBeenCalled();
    }
    const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
      secondDb as never,
      publisher as never,
      secondJournal,
      {} as never,
    );
    const restartedWorker = new TelegramManagedPostReconciliationService(
      secondDb as never,
      {} as never,
      {} as never,
      {} as never,
      { isProductionDeliveryRuntime: () => true } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      dispatcher,
    );
    expect(
      await secondDb.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
      }),
    ).toMatchObject({
      text: caption,
      mediaItems,
      scheduledAt,
      publicationSlotId,
      sourceType: 'BOT',
      sourceId: 'bot',
      botOnlySchedule: true,
      scheduleMode: 'LOCAL',
      publishMode: 'RICH_MESSAGE',
      telegramScheduledMessageIds: [],
      deliveryClaimOwner: null,
      botApiConversionIntent: null,
    });
    await expect(
      restartedWorker.publishDueLocallyScheduledManagedPosts(),
    ).resolves.toEqual({ considered: 0, published: 0, failed: 0 });
    jest.useFakeTimers({
      now: scheduledAt,
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
    });
    try {
      await expect(
        restartedWorker.publishDueLocallyScheduledManagedPosts(),
      ).resolves.toEqual({ considered: 1, published: 1, failed: 0 });
      await eventually(async () => {
        expect(
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: postId },
          }),
        ).toMatchObject({
          status,
          publishMode: 'RICH_MESSAGE',
          publicationSlotId,
          telegramMessageIds: messageIds,
          deliveryClaimOwner: null,
          publishedAt: accepted ? scheduledAt : null,
        });
      });
      await expect(
        restartedWorker.publishDueLocallyScheduledManagedPosts(),
      ).resolves.toEqual({ considered: 0, published: 0, failed: 0 });
    } finally {
      jest.useRealTimers();
    }
    if (!accepted) {
      await expect(
        postEditor(db).updateManagedPost(userId, channelId, postId, {
          text: 'Unsafe to change while awaiting retry',
        }),
      ).rejects.toThrow('send operation');
      expect(
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        }),
      ).toMatchObject({ status: 'FAILED', text: caption });
    }
    expect(remoteSend).toHaveBeenCalledTimes(1);
    expect(remoteSend).toHaveBeenCalledWith('test-only', 'sendRichMessage', {
      chat_id: telegramChatId,
      rich_message: {
        html: `<img src="${photo}"/>\n<p><b>${plainCaption}</b></p>`,
      },
    });
    expect(
      await db.telegramManagedPostSendOperation.findMany({
        where: { postId },
      }),
    ).toMatchObject([{ ordinal: 0, status: journalStatus, messageIds }]);
  });

  it('keeps the native cancellation ACK across a failed reset transaction', async () => {
    const scheduledAt = new Date(Date.now() + 300_000);
    const telegramChatId = '700000001';
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { telegramChatId },
    });
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        scheduleMode: 'TELEGRAM_NATIVE',
        scheduledAt,
        sourceType: 'MTPROTO',
        sourceId: 'original',
        telegramScheduledMessageIds: ['812'],
        telegramRemoteStatus: 'SCHEDULED',
      },
    });
    const queue = ['812', '900'];
    const deleteScheduledPost = jest.fn(
      async ({ messageIds }: { messageIds: string[] }) => {
        for (const id of messageIds) queue.splice(queue.indexOf(id), 1);
      },
    );
    const publication = new TelegramManagedPostPublicationService(
      db as never,
      {
        deleteScheduledPost,
        getScheduledHistory: async () =>
          queue.map((id) => ({
            id,
            date: scheduledAt.toISOString(),
            hasMedia: false,
            text: 'Integration fixture only',
          })),
      } as never,
      {} as never,
      {} as never,
      {
        connectedAccount: async () => ({ id: 'original' }),
        mtprotoChannelReference: () => ({ telegramChatId }),
        accountCredentials: () => ({}),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const createManagedPostRevisions = jest
      .fn()
      .mockRejectedValueOnce(new Error('DB transaction failed'));
    const service = new TelegramManagedPostScheduledResetService(
      db as never,
      {
        workspace: async () => workspaceId,
        invalidateTelegramChannelReadCache: () => {},
      } as never,
      { createManagedPostRevisions } as never,
      {} as never,
      publication,
      {} as never,
    );
    expect(
      (await service.resetChannelScheduledPosts(userId, channelId, [postId]))
        .results[0],
    ).toMatchObject({
      status: 'FAILED',
      remoteDeletedCount: 1,
    });
    expect(
      await secondDb.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
      }),
    ).toMatchObject({
      status: 'SCHEDULED',
      deliveryClaimOwner: expect.stringMatching(/^native-cancel-acked:/),
    });
    expect(
      (
        await service.resetChannelScheduledPosts(userId, channelId, [
          postId,
          'outside',
        ])
      ).results,
    ).toMatchObject([{ status: 'DRAFTED' }, { status: 'SKIPPED' }]);
    expect(deleteScheduledPost).toHaveBeenCalledTimes(1);
    expect(queue).toEqual(['900']);
  });

  it('prevents an older window result from overwriting a newer attempt or an ABA configuration', async () => {
    const campaign = await db.adCampaign.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        title: 'Window fixture',
        currency: 'USD',
        price: 1,
        priceInPrimaryCurrency: 1,
        exchangeRateToPrimary: 1,
      },
    });
    const link = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        adCampaignId: campaign.id,
        name: 'Window fixture',
        url: 'https://example.invalid/' + randomUUID(),
      },
    });
    const old = await db.adCampaignInviteLinkWindow.create({
      data: {
        adCampaignId: campaign.id,
        inviteLinkId: link.id,
        fromDate: '2025-05-09',
        timezone: 'UTC',
        // A rule the user saved: an automatic window on a link with one campaign is ignored.
        configurationToken: randomUUID(),
      },
    });
    const workspaces = { resolveWorkspaceIdForUser: async () => workspaceId };
    function hold() {
      let release!: () => void;
      let entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      const service = new AdCampaignInviteWindowsService(
        db as never,
        workspaces as never,
        {
          register: async () => {
            entered();
            await wait;
            return { joinedWithinPeriod: 99, pendingWithinPeriod: 99 };
          },
        } as never,
      );
      return {
        release,
        started,
        completion: service.refresh(userId, campaign.id),
      };
    }
    const newer = new AdCampaignInviteWindowsService(
      secondDb as never,
      workspaces as never,
      {
        register: async () => ({
          joinedWithinPeriod: 0,
          pendingWithinPeriod: 2,
        }),
      } as never,
    );
    const older = hold();
    await older.started;
    await newer.refresh(userId, campaign.id);
    older.release();
    await older.completion;
    expect(
      await db.adCampaignInviteLinkWindow.findUniqueOrThrow({
        where: { id: old.id },
      }),
    ).toMatchObject({
      joinedCount: 0,
      pendingCount: 2,
      lastAttemptStatus: 'SUCCESS',
    });
    const beforeEdit = hold();
    await beforeEdit.started;
    await newer.set(userId, campaign.id, {
      windows: [{ inviteLinkId: link.id, fromDate: '2025-05-10' }],
    });
    await newer.set(userId, campaign.id, {
      windows: [{ inviteLinkId: link.id, fromDate: old.fromDate }],
    });
    beforeEdit.release();
    await beforeEdit.completion;
    expect(
      await db.adCampaignInviteLinkWindow.findUniqueOrThrow({
        where: { id: old.id },
      }),
    ).toMatchObject({
      fromDate: old.fromDate,
      joinedCount: 0,
      pendingCount: 2,
      lastAttemptStatus: 'SUCCESS',
    });
  });

  it('starts ordinary replacement against the original instant and revision, retaining the new instant in the journal', async () => {
    const sourceId = 'original';
    const previous = new Date(Date.now() + 300_000);
    const next = new Date(previous.getTime() + 60_000);
    const owner = 'reschedule:' + randomUUID();
    const post = await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        scheduledAt: previous,
        scheduleMode: 'TELEGRAM_NATIVE',
        sourceType: 'MTPROTO',
        sourceId,
        telegramScheduledMessageIds: ['812'],
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: next,
      },
    });
    const store = new TelegramManagedPostNativeRecoveryStore(db as never);
    const identity = { postId, workspaceId, channelId, owner };
    await store.prepare({
      ...identity,
      sourceId,
      scheduledAt: next,
      previousScheduledAt: previous,
      previousSourceId: sourceId,
      oldMessageIds: ['812'],
    });
    await expect(
      store.start(identity, {
        scheduledAt: previous,
        sourceId,
        updatedAt: new Date(0),
      }),
    ).rejects.toThrow();
    await store.start(identity, {
      scheduledAt: previous,
      sourceId,
      updatedAt: post.updatedAt,
    });
    await store.failed(identity);
    await expect(
      store.prepare({
        ...identity,
        sourceId,
        scheduledAt: next,
        previousScheduledAt: previous,
        previousSourceId: sourceId,
        oldMessageIds: ['812'],
      }),
    ).rejects.toThrow();
    expect(await store.read(postId, workspaceId, channelId)).toMatchObject({
      status: 'UNKNOWN',
      scheduledAt: next,
    });
  });

  it('stores an unobserved counter separately from confirmed zero in the link and its snapshot', async () => {
    const linkPayload = {
      url: 'https://example.invalid/' + randomUUID(),
      telegramCreatorUserId: '404',
      title: 'Fixture',
      requestNeeded: true,
      createdAt: new Date(),
      usage: 0,
      requested: 0,
      usageObserved: true,
      requestedObserved: false,
    };
    const snapshots = new TelegramInviteSnapshotStore(db as never);
    const persistence = new TelegramInvitePersistenceService(
      db as never,
      {} as never,
    );
    const service = new TelegramInviteSyncService(
      db as never,
      {} as never,
      {} as never,
      {} as never,
      { notifyInviteLinksProgress: async () => {} } as never,
      {} as never,
      {} as never,
      persistence,
      {} as never,
      snapshots,
    );
    const result = await service.persistInviteLinkFromRemote({
      workspaceId,
      channelId,
      link: linkPayload as never,
      maps: {
        memberByTelegramUserId: new Map(),
        memberByUsername: new Map(),
        memberByMtprotoUsername: new Map(),
      } as never,
      processedCount: 1,
      totalLinks: 1,
      warnings: [],
      progressStep: { current: 1, total: 1 },
    });
    const stored = await db.telegramInviteLink.findUniqueOrThrow({
      where: { id: result.upserted.id },
    });
    expect(stored).toMatchObject({
      joinedCount: 0,
      joinedObserved: true,
      requestedObserved: false,
      requestedObservedAt: null,
    });
    await snapshots.persistInviteLinkSnapshots({
      workspaceId,
      channelId,
      syncedAt: new Date(),
      links: [
        {
          ...result.upserted,
          joinedCount: result.joinedObservation,
          requestedCount: result.requestedObservation,
        },
      ],
    });
    expect(
      await db.telegramInviteLinkSnapshot.findFirstOrThrow({
        where: { inviteLinkId: stored.id },
      }),
    ).toMatchObject({
      joinedCount: 0,
      requestedCount: null,
    });
  });
});
