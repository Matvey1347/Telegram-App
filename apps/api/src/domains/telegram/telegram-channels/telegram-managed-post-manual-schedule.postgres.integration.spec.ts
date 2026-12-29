import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ADVERTISE_SYSTEM_GROUP_KEY } from './telegram-channels.internal';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';

// Explicit opt-in only, localhost only. Telegram is the only stubbed boundary.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration(
  'Manual scheduling commits slot and journal on success only',
  () => {
    let db: PrismaClient;
    let workspaceId: string;
    let userId: string;
    let channelId: string;
    let slotIds: string[];
    let postIds: string[];
    const year = new Date().getUTCFullYear() + 1;
    const scheduledAt = new Date(Date.UTC(year, 0, 10, 9, 10));
    const retryAt = new Date(Date.UTC(year, 0, 1));

    const connect = () => {
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(
          new URL(connectionString!).hostname,
        )
      )
        throw new Error('Publication PostgreSQL tests require localhost');
      return testPrismaClient({
        adapter: new PrismaPg({ connectionString: connectionString! }),
      });
    };

    beforeAll(() => {
      db = connect();
    });
    afterAll(async () => db?.$disconnect());

    beforeEach(async () => {
      const id = randomUUID();
      const user = await db.user.create({
        data: {
          email: `manual-schedule-${id}@example.invalid`,
          name: 'Manual schedule fixture',
          passwordHash: 'unusable-test-fixture',
        },
      });
      userId = user.id;
      workspaceId = (
        await db.workspace.create({
          data: { name: `Manual schedule ${id}`, timezone: 'UTC' },
        })
      ).id;
      const member = await db.workspaceMember.create({
        data: { workspaceId, userId, role: 'admin' },
      });
      channelId = (
        await db.telegramChannel.create({
          data: {
            workspaceId,
            title: 'Isolated test channel',
            autoSyncEnabled: false,
            assignedMemberId: member.id,
          },
        })
      ).id;
      const calendar = await db.telegramPublicationSchedule.create({
        data: {
          workspaceId,
          name: 'Advertising fixture',
          channelAssignments: { create: { workspaceId, channelId } },
          slots: {
            create: ['09:10', '09:10'].map((time, index) => ({
              title: `${time} #${index}`,
              time,
              kind: 'AD',
            })),
          },
        },
        include: { slots: true },
      });
      slotIds = calendar.slots.map((slot) => slot.id);
      postIds = [];
      for (const title of ['first', 'second'])
        postIds.push(
          (
            await db.telegramManagedPost.create({
              data: {
                workspaceId,
                telegramChannelId: channelId,
                assignedMemberId: member.id,
                title,
                text: `Integration fixture ${title}`,
              },
            })
          ).id,
        );
    });

    afterEach(async () => {
      await db.telegramManagedPostScheduleAdmission.deleteMany({
        where: { workspaceId },
      });
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.workspace.deleteMany({ where: { id: workspaceId } });
      await db.user.deleteMany({ where: { id: userId } });
      expect(
        await db.telegramManagedPost.count({ where: { id: { in: postIds } } }),
      ).toBe(0);
      expect(await db.workspace.count({ where: { id: workspaceId } })).toBe(0);
    });

    async function advertise(ids: string[]) {
      if (!ids.length) return;
      const { assignedMemberId } =
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: ids[0] },
        });
      const { id } = await db.postGroup.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          createdByMemberId: assignedMemberId,
          title: 'Protected fixture',
          isSystem: true,
          systemKey: ADVERTISE_SYSTEM_GROUP_KEY,
        },
      });
      await db.telegramManagedPost.updateMany({
        where: { workspaceId, id: { in: ids } },
        data: { groupId: id },
      });
    }

    /** A post that already failed once: it keeps a slot and a 429 pause. */
    async function failedOnce(postId: string, transport: 'LOCAL' | 'NATIVE') {
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: { publicationSlotId: slotIds[0], status: 'FAILED' },
      });
      await db.telegramManagedPostSendOperation.create({
        data: {
          postId,
          ordinal: 0,
          workspaceId,
          channelId,
          sourceType: transport === 'LOCAL' ? 'BOT' : 'MTPROTO',
          sourceId: 'paused-sender',
          payloadHash: 'a'.repeat(64),
          status: 'REJECTED',
          errorCode: 429,
          retryAt,
        },
      });
    }

    const operations = (postId: string) =>
      db.telegramManagedPostSendOperation.findMany({
        where: { postId },
        select: { status: true, errorCode: true, retryAt: true },
      });
    const stored = (postId: string) =>
      db.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
        select: { status: true, publicationSlotId: true },
      });

    function scheduler(
      transport: 'LOCAL' | 'NATIVE',
      beforeAdmission: () => Promise<unknown>,
      client: PrismaClient = db,
    ) {
      const publisher = new TelegramManagedPostPublisherService(
        client as never,
        new TelegramManagedPostSendJournalService(client as never),
        {
          publishPost: async ({
            beforeSend,
            replacement,
          }: {
            beforeSend: () => unknown;
            replacement?: {
              beforeChange: () => unknown;
              afterCancel: () => unknown;
            };
          }) => {
            await beforeAdmission();
            await beforeSend();
            await replacement?.beforeChange();
            await replacement?.afterCancel();
            return ['9001'];
          },
        } as never,
        {
          sourcesForChannel: () =>
            Promise.resolve([
              {
                sourceType: transport === 'LOCAL' ? 'BOT' : 'MTPROTO',
                sourceId: 'sender',
                permissions: {
                  canPostMessages: true,
                  canDeleteMessages: true,
                },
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
            if (transport === 'LOCAL') await beforeAdmission();
            return 'fixture';
          },
          telegramMessageUrlsForPost: () => [],
        } as never,
        new TelegramManagedPostPresentationService(
          new TelegramManagedPostIdentityService(client as never),
        ),
        new TelegramManagedPostRevisionStore(client as never),
        { normalizePostGroupNumbering: jest.fn() } as never,
        {
          persistMediaUrls: () => ({ imageUrls: [], mediaItems: [] }),
        } as never,
        {} as never,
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
      return (postId: string, publicationSlotId: string) =>
        publication.scheduleManagedPost(userId, channelId, postId, {
          scheduledAt: scheduledAt.toISOString(),
          publicationSlotId,
        });
    }

    describe.each(['LOCAL', 'NATIVE'] as const)('%s', (transport) => {
      it('forgets a move asked for before the new schedule', async () => {
        const asked = new Date(+scheduledAt + 3_600_000);
        await db.telegramManagedPost.update({
          where: { id: postIds[0] },
          data: {
            scheduleTargetAt: asked,
            scheduleCheckAt: new Date(),
            scheduleIntentTimes: [asked],
            scheduleIntentRevision: 3,
          },
        });

        await scheduler(transport, () => Promise.resolve())(
          postIds[0],
          slotIds[0],
        );

        expect(
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: postIds[0] },
          }),
        ).toMatchObject({
          status: 'SCHEDULED',
          scheduledAt,
          scheduleTargetAt: null,
          scheduleCheckAt: null,
          scheduleIntentTimes: [],
          scheduleIntentRevision: 4,
        });
      });

      it('keeps the slot and the 429 pause when scheduling is refused', async () => {
        const [postId] = postIds;
        await failedOnce(postId, transport);
        const schedule = scheduler(transport, () =>
          Promise.reject(new Error('refused before admission')),
        );

        await expect(schedule(postId, slotIds[1])).rejects.toThrow(
          'refused before admission',
        );

        expect((await stored(postId)).publicationSlotId).toBe(slotIds[0]);
        expect(await operations(postId)).toEqual([
          { status: 'REJECTED', errorCode: 429, retryAt },
        ]);
      });

      it('commits the slot and clears the rejection once scheduled', async () => {
        const [postId] = postIds;
        await failedOnce(postId, transport);
        const schedule = scheduler(transport, () => Promise.resolve());

        await schedule(postId, slotIds[1]);

        expect(await stored(postId)).toEqual({
          status: 'SCHEDULED',
          publicationSlotId: slotIds[1],
        });
        expect(await operations(postId)).toEqual([]);
      });

      it.each([
        ['organic posts', 'AD', []],
        ['advertising posts', 'AD', [0, 1]],
        ['advertising posts', 'CONTENT', [0, 1]],
        ['an organic and an advertising post', 'AD', [1]],
      ] as const)(
        'lets only one of two parallel %s take a %s slot',
        async (_, kind, advertising) => {
          await db.telegramPublicationScheduleSlot.update({
            where: { id: slotIds[0] },
            data: { kind },
          });
          await advertise(advertising.map((index: number) => postIds[index]));
          // Both pass the early vacancy check before either one is admitted.
          let waiting = 0;
          let open!: () => void;
          const together = new Promise<void>((resolve) => (open = resolve));
          const schedule = scheduler(transport, () => {
            if (++waiting === 2) open();
            return together;
          });

          const results = await Promise.allSettled(
            postIds.map((postId) => schedule(postId, slotIds[0])),
          );

          expect(results.map((result) => result.status).sort()).toEqual([
            'fulfilled',
            'rejected',
          ]);
          expect(
            await db.telegramManagedPost.count({
              where: { workspaceId, publicationSlotId: slotIds[0] },
            }),
          ).toBe(1);
        },
      );

      /** Holds every transaction of this client open until released. */
      function heldOpen() {
        let reached!: () => void;
        let release!: () => void;
        const written = new Promise<void>((resolve) => (reached = resolve));
        const resume = new Promise<void>((resolve) => (release = resolve));
        const client = new Proxy(db, {
          get(target, key) {
            if (key === '$transaction')
              return (run: (tx: unknown) => Promise<unknown>) =>
                target.$transaction(async (tx) => {
                  const result = await run(tx);
                  reached();
                  await resume;
                  return result;
                });
            const value = Reflect.get(target, key) as unknown;
            return typeof value === 'function'
              ? (value.bind(target) as unknown)
              : value;
          },
        });
        return { client, written, release };
      }

      it('refuses a content post while an advertising post claims its content slot', async () => {
        const [adId, organicId] = postIds;
        await db.telegramPublicationScheduleSlot.update({
          where: { id: slotIds[0] },
          data: { kind: 'CONTENT' },
        });
        await advertise([adId]);
        const ready = () => Promise.resolve();
        const { client, written, release } = heldOpen();
        const advertising = scheduler(
          transport,
          ready,
          client,
        )(adId, slotIds[0]);
        try {
          // The advertising claim has not committed: nothing of it is visible yet.
          await written;
          await expect(
            scheduler(transport, ready)(organicId, slotIds[0]),
          ).rejects.toThrow('already in progress');
        } finally {
          release();
        }
        await advertising;
        expect((await stored(adId)).status).toBe('SCHEDULED');
        expect((await stored(organicId)).publicationSlotId).toBeNull();
      });

      it('admits an advertising post as the early check does', async () => {
        const [postId, neighbourId] = postIds;
        await advertise([postId]);
        // Not at this exact instant and not a slot request: never refused it.
        await db.telegramManagedPost.update({
          where: { id: neighbourId },
          data: {
            status: 'SCHEDULED',
            scheduledAt: new Date(+scheduledAt + 500),
          },
        });
        await db.telegramManagedPostScheduleAdmission.create({
          data: {
            postId: neighbourId,
            workspaceId,
            channelId,
            scheduledAt,
            payloadHash: 'b'.repeat(64),
          },
        });

        await scheduler(transport, () => Promise.resolve())(postId, slotIds[0]);

        expect(await stored(postId)).toEqual({
          status: 'SCHEDULED',
          publicationSlotId: slotIds[0],
        });
      });
    });

    it('still moves a native schedule that carries an old rejection', async () => {
      const [postId] = postIds;
      await failedOnce(postId, 'NATIVE');
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: {
          status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE',
          scheduledAt: new Date(+scheduledAt + 3_600_000),
          sourceType: 'MTPROTO',
          sourceId: 'sender',
          telegramScheduledMessageIds: ['7001'],
        },
      });

      await scheduler('NATIVE', () => Promise.resolve())(postId, slotIds[1]);

      expect(await stored(postId)).toEqual({
        status: 'SCHEDULED',
        publicationSlotId: slotIds[1],
      });
      expect(await operations(postId)).toEqual([]);
    });

    /** Admission and the accepted IDs commit; the projection write fails. */
    function failingProjection() {
      const failing = (tx: object) =>
        new Proxy(tx, {
          get: (target, key) =>
            key === 'telegramManagedPost'
              ? new Proxy(Reflect.get(target, key) as object, {
                  get: (delegate, method) =>
                    method === 'update'
                      ? () => Promise.reject(new Error('projection failed'))
                      : (Reflect.get(delegate, method) as unknown),
                })
              : (Reflect.get(target, key) as unknown),
        });
      return new Proxy(db, {
        get(target, key) {
          if (key === '$transaction')
            return (run: unknown) =>
              typeof run === 'function'
                ? target.$transaction((tx) =>
                    (run as (client: unknown) => Promise<unknown>)(failing(tx)),
                  )
                : target.$transaction(run as never);
          const value = Reflect.get(target, key) as unknown;
          return typeof value === 'function'
            ? (value.bind(target) as unknown)
            : value;
        },
      });
    }

    it('keeps the slot of an accepted native schedule whose projection fails', async () => {
      const [postId] = postIds;
      await failedOnce(postId, 'NATIVE');
      const ready = () => Promise.resolve();

      await scheduler('NATIVE', ready, failingProjection())(postId, slotIds[1]);

      expect(await stored(postId)).toEqual({
        status: 'SCHEDULED',
        publicationSlotId: slotIds[1],
      });
      expect(await operations(postId)).toEqual([]);
    });
  },
);
