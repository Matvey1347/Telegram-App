import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ADVERTISE_SYSTEM_GROUP_KEY } from './telegram-channels.internal';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

// Explicit opt-in only, localhost only. Telegram is the only stubbed boundary.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('A failed post waiting for its retry keeps its slot', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let memberId: string;
  let channelId: string;
  let slotId: string;
  const scheduledAt = new Date(
    Date.UTC(new Date().getUTCFullYear() + 1, 0, 10, 9, 10),
  );
  const retryAt = new Date(+scheduledAt + 60_000);

  beforeAll(() => {
    const { hostname } = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname))
      throw new Error('Publication PostgreSQL tests require localhost');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
  });
  afterAll(async () => db?.$disconnect());

  beforeEach(async () => {
    const id = randomUUID();
    userId = (
      await db.user.create({
        data: {
          email: `retry-slot-${id}@example.invalid`,
          name: 'Retry slot fixture',
          passwordHash: 'unusable-test-fixture',
        },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({
        data: { name: `Retry slot ${id}`, timezone: 'UTC' },
      })
    ).id;
    memberId = (
      await db.workspaceMember.create({
        data: { workspaceId, userId, role: 'admin' },
      })
    ).id;
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Isolated test channel',
          autoSyncEnabled: false,
          assignedMemberId: memberId,
        },
      })
    ).id;
    const calendar = await db.telegramPublicationSchedule.create({
      data: {
        workspaceId,
        name: 'Retry fixture',
        channelAssignments: { create: { workspaceId, channelId } },
        slots: { create: { title: 'Slot', time: '09:10', kind: 'AD' } },
      },
      include: { slots: true },
    });
    slotId = calendar.slots[0].id;
  });

  afterEach(async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
  });

  const create = (
    title: string,
    data: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
  ) =>
    db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: memberId,
        title,
        text: `Integration fixture ${title}`,
        ...data,
      },
    });
  const waiting = {
    status: 'FAILED',
    scheduleMode: 'LOCAL',
    scheduledAt,
    deliveryAttemptCount: 1,
    deliveryNextAttemptAt: retryAt,
  } as const;
  const advertiseGroup = async () =>
    (
      await db.postGroup.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          createdByMemberId: memberId,
          title: 'Protected fixture',
          isSystem: true,
          systemKey: ADVERTISE_SYSTEM_GROUP_KEY,
        },
      })
    ).id;
  const status = async (id: string) =>
    (await db.telegramManagedPost.findUniqueOrThrow({ where: { id } })).status;

  function services(
    sourceType: 'BOT' | 'MTPROTO',
    beforeAdmission: () => Promise<unknown> = () => Promise.resolve(),
  ) {
    const journal = new TelegramManagedPostSendJournalService(db as never);
    let messageId = 9000;
    const publisher = new TelegramManagedPostPublisherService(
      db as never,
      journal,
      {
        publishPost: async (params: { beforeSend?: () => unknown }) => {
          await beforeAdmission();
          await params.beforeSend?.();
          return [String(++messageId)];
        },
      } as never,
      {
        sourcesForChannel: () =>
          Promise.resolve([
            {
              sourceType,
              sourceId: 'sender',
              permissions: { canPostMessages: true, canDeleteMessages: true },
            },
          ]),
      } as never,
      {} as never,
      {
        mtprotoChannelReference: () => ({ telegramChatId: '700000001' }),
        isProductionDeliveryRuntime: () => true,
        isCapabilityStale: () => false,
        connectedAccount: () => Promise.resolve({}),
        accountCredentials: () => ({}),
        botTokenForSource: async () => {
          await beforeAdmission();
          return 'fixture';
        },
        telegramMessageUrlsForPost: () => [],
      } as never,
      new TelegramManagedPostPresentationService(
        new TelegramManagedPostIdentityService(db as never),
      ),
      new TelegramManagedPostRevisionStore(db as never),
      { normalizePostGroupNumbering: jest.fn() } as never,
      { persistMediaUrls: () => ({ imageUrls: [], mediaItems: [] }) } as never,
      {} as never,
      new TelegramManagedPostNativeRecoveryStore(db as never),
    );
    const stub = {} as never;
    const publication = new TelegramManagedPostPublicationService(
      db as never,
      stub,
      stub,
      stub,
      stub,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      stub,
      stub,
      stub,
      stub,
      publisher,
    );
    return {
      schedule: (postId: string) =>
        publication.scheduleManagedPost(userId, channelId, postId, {
          scheduledAt: scheduledAt.toISOString(),
          publicationSlotId: slotId,
        }),
      place: async (post: { id: string; updatedAt: Date }) =>
        publication.scheduleManagedPost(userId, channelId, post.id, {
          scheduledAt: scheduledAt.toISOString(),
          reviewedDraftUpdatedAt: post.updatedAt.toISOString(),
        }),
      dispatcher: new TelegramManagedPostDeliveryDispatcherService(
        db as never,
        publication,
        journal,
        stub,
      ),
    };
  }

  describe.each(['BOT', 'MTPROTO'] as const)('%s', (sourceType) => {
    it.each(['organic', 'advertising'])(
      'refuses another %s post until the retry is gone',
      async (kind) => {
        const failed = await create('waiting', waiting);
        const other = await create('other', {
          groupId: kind === 'advertising' ? await advertiseGroup() : null,
        });
        const { schedule } = services(sourceType);

        await expect(schedule(other.id)).rejects.toThrow('already used');
        expect(await status(other.id)).toBe('DRAFT');

        await db.telegramManagedPost.update({
          where: { id: failed.id },
          data: { deliveryNextAttemptAt: null },
        });
        await schedule(other.id);
        expect(await status(other.id)).toBe('SCHEDULED');
      },
    );

    it.each(['organic', 'advertising'])(
      'refuses an %s post inside the claim when the retry appears after the early check',
      async (kind) => {
        const other = await create('other', {
          groupId: kind === 'advertising' ? await advertiseGroup() : null,
        });
        const { schedule } = services(sourceType, () =>
          create('waiting', waiting),
        );

        await expect(schedule(other.id)).rejects.toThrow('already used');
        expect(await status(other.id)).toBe('DRAFT');
      },
    );

    it.each([
      ['advertising', 'organic', false, 'SCHEDULED'],
      ['advertising', 'advertising', false, 'DRAFT'],
      ['organic', 'organic', false, 'DRAFT'],
      // An organic post already scheduled there refuses an ad, as before.
      ['advertising', 'organic', true, 'DRAFT'],
    ] as const)(
      'in a content slot schedules an %s post against a waiting %s one (another scheduled: %s): %s',
      async (kind, waitingKind, scheduledToo, expected) => {
        await db.telegramPublicationScheduleSlot.update({
          where: { id: slotId },
          data: { kind: 'CONTENT' },
        });
        const group = await advertiseGroup();
        const groupId = (of: string) => (of === 'advertising' ? group : null);
        await create('waiting', { ...waiting, groupId: groupId(waitingKind) });
        if (scheduledToo)
          await create('scheduled', { status: 'SCHEDULED', scheduledAt });
        const other = await create('other', { groupId: groupId(kind) });

        const attempt = services(sourceType).schedule(other.id);
        if (expected === 'DRAFT')
          await expect(attempt).rejects.toThrow('already used');
        else await attempt;

        expect(await status(other.id)).toBe(expected);
      },
    );

    it('refuses a draft placed from its preview without a slot until the retry is gone', async () => {
      const failed = await create('waiting', waiting);
      const draft = await create('draft');
      const { place } = services(sourceType);

      await expect(place(draft)).rejects.toThrow('already used');
      expect(await status(draft.id)).toBe('DRAFT');

      await db.telegramManagedPost.update({
        where: { id: failed.id },
        data: { deliveryNextAttemptAt: null },
      });
      await place(draft);
      expect(await status(draft.id)).toBe('SCHEDULED');
    });

    it('lets the waiting post itself be scheduled again', async () => {
      const failed = await create('waiting', waiting);
      await services(sourceType).schedule(failed.id);
      expect(await status(failed.id)).toBe('SCHEDULED');
    });
  });

  it.each(['organic', 'advertising'])(
    'still sends both the %s post already scheduled there and the retry',
    async (kind) => {
      const past = new Date(Date.now() - 1000);
      const failed = await create('waiting', {
        ...waiting,
        scheduledAt: past,
        deliveryNextAttemptAt: past,
      });
      const other = await create('other', {
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        scheduledAt: past,
        publicationSlotId: slotId,
        groupId: kind === 'advertising' ? await advertiseGroup() : null,
      });
      const { dispatcher } = services('MTPROTO');

      // The post goes out while the other one still waits; then the retry does.
      for (const post of [other, failed]) {
        expect(await dispatcher.dispatch(post)).toBe(true);
        const claimed = async () =>
          (
            await db.telegramManagedPost.findUniqueOrThrow({
              where: { id: post.id },
            })
          ).deliveryClaimOwner;
        for (let i = 0; i < 200 && (await claimed()); i++)
          await new Promise((resolve) => setTimeout(resolve, 20));
        expect(await status(post.id)).toBe('PUBLISHED');
      }
    },
  );

  it('shows the slot as taken, so the autopilot does not pick it', async () => {
    const failed = await create('waiting', waiting);
    const calendar = new TelegramPublicationSchedulesService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      {} as never,
    );
    const range = {
      from: new Date(+scheduledAt - 60_000).toISOString(),
      to: new Date(+scheduledAt + 60_000).toISOString(),
    };
    const read = async () => [
      (await calendar.occurrences(userId, channelId, range))[0].state,
      (
        await calendar.occurrencesByChannels(userId, {
          ...range,
          channelIds: channelId,
        })
      )[channelId][0].state,
    ];

    expect(await read()).toEqual(['OCCUPIED', 'OCCUPIED']);
    await db.telegramManagedPost.update({
      where: { id: failed.id },
      data: { deliveryNextAttemptAt: null },
    });
    expect(await read()).toEqual(['AVAILABLE', 'AVAILABLE']);
  });
});
