import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { MutualPromotionLifecycleService } from './mutual-promotion-lifecycle.service';
import { MutualPromotionBoundaryService } from './mutual-promotion-boundary.service';
import { managedPostScheduleContentHash } from '../../telegram/telegram-channels/telegram-managed-post-schedule-admission';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import type { Prisma } from '@prisma/client';
import {
  assertMutualPromotionWorkLease,
  claimMutualPromotionWork,
  MutualPromotionWorkLeaseLost,
} from './mutual-promotion-work-lease';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

integration('Folder VP work lease fencing in PostgreSQL', () => {
  let db: PrismaClient;
  let other: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let postId: string;
  let folderId: string;
  let deliveryId: string;
  let workId: string;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error(
        'Folder VP fencing requires an isolated localhost database',
      );
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    other = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });
  beforeEach(async () => {
    userId = (
      await db.user.create({
        data: {
          email: `folder-fence-${randomUUID()}@example.invalid`,
          name: 'Folder fencing fixture',
          passwordHash: 'unusable-fixture',
        },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({ data: { name: 'Folder fencing fixture' } })
    ).id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'admin' },
    });
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        assignedMemberId: member.id,
        title: 'Synthetic channel',
        autoSyncEnabled: false,
      },
    });
    const now = new Date();
    folderId = (
      await db.mutualPromotionFolder.create({
        data: {
          workspaceId,
          createdByUserId: userId,
          title: 'Synthetic folder',
          status: 'DELETING',
          startsAt: new Date(now.getTime() - 120_000),
          endsAt: new Date(now.getTime() + 120_000),
          cancelledAt: now,
        },
      })
    ).id;
    const link = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channel.id,
        name: 'Fixture',
        url: `https://example.invalid/${randomUUID()}`,
      },
    });
    const participant = await db.mutualPromotionFolderParticipant.create({
      data: {
        workspaceId,
        folderId,
        telegramChannelId: channel.id,
        inviteLinkId: link.id,
        role: 'PUBLISHER',
        inviteLinkMode: 'REUSABLE',
      },
    });
    const folderPost = await db.mutualPromotionFolderPost.create({
      data: {
        workspaceId,
        folderId,
        title: 'Fixture',
        scheduledAt: now,
        position: 0,
      },
    });
    postId = (
      await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          assignedMemberId: member.id,
          title: 'Fixture',
          status: 'PUBLISHED',
          telegramRemoteStatus: 'PUBLISHED',
          telegramMessageIds: ['1'],
          scheduledAt: now,
          publishedAt: now,
        },
      })
    ).id;
    deliveryId = (
      await db.mutualPromotionPostDelivery.create({
        data: {
          workspaceId,
          folderPostId: folderPost.id,
          participantId: participant.id,
          telegramChannelId: channel.id,
          managedPostId: postId,
          status: 'PUBLISHED',
        },
      })
    ).id;
    workId = (
      await db.mutualPromotionWorkItem.create({
        data: {
          workspaceId,
          folderId,
          kind: 'FINISH_FOLDER',
          idempotencyKey: randomUUID(),
          dueAt: now,
          nextAttemptAt: now,
        },
      })
    ).id;
  });
  afterEach(async () => {
    await db.mutualPromotionFolder.deleteMany({
      where: { id: folderId, workspaceId },
    });
    await db.telegramManagedPost.deleteMany({
      where: { id: postId, workspaceId },
    });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), other?.$disconnect()]);
  });

  it('rejects an expired token, including takeover by a legacy worker that does not change leaseOwner', async () => {
    const claim = await claimMutualPromotionWork(db, workId, new Date());
    expect(claim).not.toBeNull();
    if (!claim) throw new Error('missing claim');
    await db.mutualPromotionWorkItem.update({
      where: { id: workId },
      data: { leaseExpiresAt: new Date(0) },
    });
    await expect(
      db.$transaction((tx) => assertMutualPromotionWorkLease(tx, claim)),
    ).rejects.toBeInstanceOf(MutualPromotionWorkLeaseLost);
    const now = new Date();
    await other.mutualPromotionWorkItem.update({
      where: { id: workId },
      data: {
        claimedAt: now,
        leaseExpiresAt: new Date(now.getTime() + 60_000),
        attemptCount: { increment: 1 },
      },
    });
    await expect(
      db.$transaction((tx) => assertMutualPromotionWorkLease(tx, claim)),
    ).rejects.toBeInstanceOf(MutualPromotionWorkLeaseLost);
  });

  it('retains the native cancellation claim during takeover and never repeats an in-flight exact cancellation', async () => {
    const bookedAt = new Date(Date.now() + 3_600_000);
    const current = await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        status: 'SCHEDULED',
        telegramRemoteStatus: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramMessageIds: [],
        telegramScheduledMessageIds: ['321'],
        publishedAt: null,
        scheduledAt: bookedAt,
        sourceId: 'synthetic-original-account',
        sourceType: 'MTPROTO',
        nativeTelegramChatId: '123',
        nativeTelegramUserId: '456',
      },
    });
    await db.telegramChannel.update({
      where: { id: current.telegramChannelId },
      data: { telegramChatId: '123' },
    });
    const first = await claimMutualPromotionWork(db, workId, new Date());
    if (!first) throw new Error('missing first lease');
    const entered = deferred<void>();
    const release = deferred<void>();
    const deleteScheduledPost = jest.fn(async () => {
      entered.resolve();
      await release.promise;
    });
    const mtproto = {
      getScheduledMessagesByIds: jest.fn(() =>
        Promise.resolve([
          {
            id: '321',
            text: '',
            hasMedia: false,
            date: new Date(
              Math.floor(bookedAt.getTime() / 1000) * 1000,
            ).toISOString(),
          },
        ]),
      ),
      deleteScheduledPost,
    };
    const access = {
      connectedAccount: jest.fn(() =>
        Promise.resolve({ telegramUserId: '456' }),
      ),
      accountCredentials: jest.fn(() => ({})),
      mtprotoChannelReference: jest.fn(() => ({ telegramChatId: '123' })),
    };
    const service = (client: PrismaClient) =>
      new TelegramManagedPostRemoteDeletionService(
        client as never,
        {} as never,
        access as never,
        mtproto as never,
        {} as never,
        {} as never,
      );
    const remove = (client: PrismaClient, claim: NonNullable<typeof first>) =>
      service(client).deletePublishedManagedPosts({
        workspaceId,
        managedPostIds: [postId],
        exactNativeSchedules: true,
        beforeRemoteMutation: (tx?: Prisma.TransactionClient) =>
          tx
            ? assertMutualPromotionWorkLease(tx, claim)
            : client.$transaction((transaction) =>
                assertMutualPromotionWorkLease(transaction, claim),
              ),
      });
    const old = remove(db, first);
    await Promise.race([
      entered.promise,
      old.then(() => {
        throw new Error('old cancellation did not start');
      }),
    ]);
    try {
      expect(
        (
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: postId },
          })
        ).deliveryClaimOwner,
      ).toMatch(/^native-cancel:folder:/);
      await other.mutualPromotionWorkItem.update({
        where: { id: workId },
        data: { leaseExpiresAt: new Date(0) },
      });
      const second = await claimMutualPromotionWork(other, workId, new Date());
      if (!second) throw new Error('missing second lease');
      await expect(remove(other, second)).resolves.toMatchObject({
        failed: 1,
        deleted: 0,
        results: [{ postId, success: false, verificationRequired: true }],
      });
      expect(deleteScheduledPost).toHaveBeenCalledTimes(1);
      release.resolve();
      await expect(old).resolves.toMatchObject({ failed: 0, deleted: 1 });
      expect(
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        }),
      ).toMatchObject({
        telegramRemoteStatus: 'AUTO_DELETED',
        deliveryClaimOwner: null,
      });
    } finally {
      release.resolve();
      await old.catch(() => undefined);
    }
  });

  it.each([false, true])(
    'only cleans a post published after uncertain native cancellation with verified identity (%s)',
    async (verified) => {
      const row = await db.telegramManagedPost.update({
        where: { id: postId },
        data: {
          status: 'PUBLISHED',
          telegramRemoteStatus: 'PUBLISHED',
          scheduleMode: 'TELEGRAM_NATIVE',
          telegramMessageIds: ['412'],
          telegramScheduledMessageIds: [],
          scheduledAt: null,
          nativeTelegramChatId: '123',
          nativeTelegramUserId: '456',
          sourceId: 'original-account',
          sourceType: 'MTPROTO',
          telegramIdVerificationStatus: 'VERIFIED',
          deliveryClaimOwner: 'native-cancel:folder:synthetic',
        },
      });
      await db.telegramChannel.update({
        where: { id: row.telegramChannelId },
        data: { telegramChatId: '123' },
      });
      if (verified) {
        const linked = await db.mutualPromotionPostDelivery.findUniqueOrThrow({
          where: { id: deliveryId },
          include: { folderPost: true },
        });
        await db.telegramManagedPostNativeCancellationEvidence.create({
          data: {
            postId,
            workspaceId,
            channelId: row.telegramChannelId,
            claimOwner: 'native-cancel:folder:synthetic',
            nativeTelegramChatId: '123',
            nativeTelegramUserId: '456',
            nativeSourceId: 'original-account',
            bookedAt: linked.folderPost.scheduledAt,
            publishedMessageIds: ['412'],
            payloadHash: managedPostScheduleContentHash(row),
          },
        });
      }
      const deleteMessages = jest.fn(() =>
        Promise.resolve(new Map<number, string>()),
      );
      const deletion = new TelegramManagedPostRemoteDeletionService(
        db as never,
        {
          sourcesForChannel: () =>
            Promise.resolve([
              {
                sourceId: 'original-account',
                sourceType: 'MTPROTO',
                permissions: { canDeleteMessages: true },
              },
            ]),
        } as never,
        {} as never,
        {} as never,
        {} as never,
        { deleteMessages } as never,
      );
      const lifecycle = new MutualPromotionLifecycleService(
        db as never,
        new MutualPromotionBoundaryService(db as never),
        {} as never,
        deletion,
      );
      const result = await lifecycle.processDueActions({ lane: 'maintenance' });
      expect(result.completed).toBe(Number(verified));
      expect(deleteMessages).toHaveBeenCalledTimes(Number(verified));
      const post = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
      });
      expect(post.telegramRemoteStatus).toBe(
        verified ? 'AUTO_DELETED' : 'PUBLISHED',
      );
      expect(post.deliveryClaimOwner).toBe(
        verified ? null : 'native-cancel:folder:synthetic',
      );
    },
  );

  it.each([false, true])(
    'does not let delayed cancellation outcome overwrite successor (success=%s)',
    async (success) => {
      const entered = deferred<void>();
      const release = deferred<void>();
      type Result = {
        results: { postId: string; success: boolean; error?: string }[];
      };
      const staleDelete = jest.fn(
        async (input: {
          beforeRemoteMutation: () => Promise<void>;
        }): Promise<Result> => {
          await input.beforeRemoteMutation();
          entered.resolve();
          await release.promise;
          return {
            results: [
              {
                postId,
                success,
                error: success ? undefined : 'Late remote error',
              },
            ],
          };
        },
      );
      const winnerDelete = jest.fn(
        async (input: {
          beforeRemoteMutation: () => Promise<void>;
        }): Promise<Result> => {
          await input.beforeRemoteMutation();
          await other.telegramManagedPost.update({
            where: { id: postId },
            data: { telegramRemoteStatus: 'AUTO_DELETED' },
          });
          return { results: [{ postId, success: true }] };
        },
      );
      const service = (client: PrismaClient, deletion: unknown) =>
        new MutualPromotionLifecycleService(
          client as never,
          new MutualPromotionBoundaryService(client as never),
          {} as never,
          { deletePublishedManagedPosts: deletion } as never,
        );
      const oldService = service(db, staleDelete);
      const newService = service(other, winnerDelete);
      const old = oldService.processDueActions({ lane: 'maintenance' });
      await Promise.race([
        entered.promise,
        old.then(() => {
          throw new Error('old worker did not start deletion');
        }),
      ]);
      try {
        await other.mutualPromotionWorkItem.update({
          where: { id: workId },
          data: { leaseExpiresAt: new Date(0) },
        });
        const winner = await newService.processDueActions({
          lane: 'maintenance',
        });
        expect(winner.completed).toBe(1);
        const work = await other.mutualPromotionWorkItem.findUniqueOrThrow({
          where: { id: workId },
        });
        const delivery =
          await other.mutualPromotionPostDelivery.findUniqueOrThrow({
            where: { id: deliveryId },
          });
        const folder = await other.mutualPromotionFolder.findUniqueOrThrow({
          where: { id: folderId },
        });
        expect(work.status).toBe('COMPLETED');
        expect(delivery.status).toBe('DELETED');
        expect(folder.status).toBe('CANCELLED');
        release.resolve();
        await expect(old).resolves.toMatchObject({
          completed: 0,
          failed: 0,
          retried: 0,
        });
        expect(
          await db.mutualPromotionWorkItem.findUniqueOrThrow({
            where: { id: workId },
          }),
        ).toEqual(work);
        expect(
          await db.mutualPromotionPostDelivery.findUniqueOrThrow({
            where: { id: deliveryId },
          }),
        ).toEqual(delivery);
        expect(
          await db.mutualPromotionFolder.findUniqueOrThrow({
            where: { id: folderId },
          }),
        ).toEqual(folder);
        expect(staleDelete).toHaveBeenCalledTimes(1);
        expect(winnerDelete).toHaveBeenCalledTimes(1);
      } finally {
        release.resolve();
        await old.catch(() => undefined);
      }
    },
  );
});
