import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { claimPostBatchDelivery } from './telegram-post-batch-claim.store';
import {
  assertLivePostBatchClaim,
  PostBatchClaimLost,
  TelegramPostBatchClaimLeaseService,
} from './telegram-post-batch-claim-lease.service';
import { UnsettledPostBatchPublicationError } from './telegram-post-batch-publication-runner.service';
import { TelegramPostBatchLifecycleService } from './telegram-post-batch-lifecycle.service';
import { TelegramPostBatchDueReadService } from './telegram-post-batch-due-read.service';
import { TelegramPostBatchStatusService } from './telegram-post-batch-status.service';
import type { ClaimedPostBatchDelivery } from './telegram-post-batch-lifecycle.utils';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

integration('Mass publication lease and lane isolation in PostgreSQL', () => {
  let db: PrismaClient;
  let other: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let memberId: string;
  let channelId: string;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('Batch lease tests require isolated localhost');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    other = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });
  beforeEach(async () => {
    workspaceId = (
      await db.workspace.create({ data: { name: 'Synthetic batch fencing' } })
    ).id;
    userId = (
      await db.user.create({
        data: {
          email: `batch-fence-${randomUUID()}@example.invalid`,
          name: 'Fixture',
          passwordHash: 'unusable',
        },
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
          title: 'Synthetic channel',
          assignedMemberId: memberId,
          autoSyncEnabled: false,
        },
      })
    ).id;
  });
  afterEach(async () => {
    await db.telegramPostBatch.deleteMany({ where: { workspaceId } });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), other?.$disconnect()]);
  });

  async function fixture(
    status: 'SCHEDULED' | 'PUBLISHED' = 'SCHEDULED',
    scheduledAt = new Date(Date.now() - 60_000),
  ) {
    const batch = await db.telegramPostBatch.create({
      data: {
        workspaceId,
        createdByMemberId: memberId,
        title: 'Fixture',
        status: 'ACTIVE',
        channelIds: [channelId],
      },
    });
    const post = await db.telegramPostBatchPost.create({
      data: {
        workspaceId,
        batchId: batch.id,
        title: 'Fixture',
        position: 0,
        text: 'Synthetic text',
        action: 'SCHEDULE',
        scheduledAt,
      },
    });
    const managed = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: memberId,
        title: 'Fixture',
        text: 'Synthetic text',
        status,
        scheduleMode: 'BATCH',
        scheduledAt,
        ...(status === 'PUBLISHED' && {
          telegramRemoteStatus: 'PUBLISHED',
          telegramMessageIds: ['1'],
          publishedAt: scheduledAt,
        }),
      },
    });
    const row = await db.telegramPostBatchDelivery.create({
      data: {
        workspaceId,
        batchId: batch.id,
        batchPostId: post.id,
        telegramChannelId: channelId,
        managedPostId: managed.id,
        action: 'SCHEDULE',
        scheduledAt,
        status,
        nextAttemptAt: status === 'SCHEDULED' ? scheduledAt : null,
        deleteAfterHours: 24,
        ...(status === 'PUBLISHED' && {
          publishedAt: scheduledAt,
          deleteAt: new Date(Date.now() - 1000),
        }),
      },
    });
    return { batch, row, managed };
  }
  const lifecycle = (
    client: PrismaClient,
    runner: unknown = {},
    deletion: unknown = {},
  ) =>
    new TelegramPostBatchLifecycleService(
      client as never,
      deletion as never,
      new TelegramPostBatchDueReadService(client as never),
      new TelegramPostBatchStatusService(client as never),
      new TelegramPostBatchClaimLeaseService(client as never),
      runner as never,
    );

  it('claims one token using database clock, rejects expiry and stale terminal projection after takeover', async () => {
    const { row, managed } = await fixture();
    const attempts = await Promise.all([
      claimPostBatchDelivery(db, row.id, 'PUBLISHING'),
      claimPostBatchDelivery(other, row.id, 'PUBLISHING'),
    ]);
    const [first] = attempts.filter((claim) => claim !== null);
    expect(attempts.filter((claim) => claim === null)).toHaveLength(1);
    if (!first) throw new Error('no claim');
    const claimed = { ...first, workspaceId };
    await db.$transaction((tx) =>
      assertLivePostBatchClaim(tx, claimed, 'PUBLISHING'),
    );
    await other.telegramPostBatchDelivery.update({
      where: { id: row.id },
      data: { claimExpiresAt: new Date(0) },
    });
    await expect(
      db.$transaction((tx) =>
        assertLivePostBatchClaim(tx, claimed, 'PUBLISHING'),
      ),
    ).rejects.toBeInstanceOf(PostBatchClaimLost);
    const second = await claimPostBatchDelivery(other, row.id, 'PUBLISHING');
    expect(second?.claimOwner).not.toBe(first.claimOwner);
    const mark = lifecycle(db) as unknown as {
      markPublished(
        delivery: ClaimedPostBatchDelivery,
        at: Date,
        hours: number,
      ): Promise<{ count: number }>;
    };
    const stale = {
      ...row,
      ...first,
      managedPost: managed,
    } as unknown as ClaimedPostBatchDelivery;
    await expect(mark.markPublished(stale, new Date(), 24)).resolves.toEqual({
      count: 0,
    });
    expect(
      await db.telegramPostBatchDelivery.findUniqueOrThrow({
        where: { id: row.id },
      }),
    ).toMatchObject({
      status: 'PUBLISHING',
      claimOwner: second?.claimOwner,
      attemptCount: 2,
    });
  });

  it('does not claim a future booking or a terminal batch', async () => {
    const future = await fixture('SCHEDULED', new Date(Date.now() + 60_000));
    await db.telegramPostBatchDelivery.update({
      where: { id: future.row.id },
      data: { nextAttemptAt: new Date(0) },
    });
    await expect(
      claimPostBatchDelivery(db, future.row.id, 'PUBLISHING'),
    ).resolves.toBeNull();
    const terminal = await fixture();
    await db.telegramPostBatch.update({
      where: { id: terminal.batch.id },
      data: { status: 'COMPLETED' },
    });
    await expect(
      claimPostBatchDelivery(other, terminal.row.id, 'PUBLISHING'),
    ).resolves.toBeNull();
    expect(
      (
        await db.telegramPostBatchDelivery.findUniqueOrThrow({
          where: { id: future.row.id },
        })
      ).attemptCount,
    ).toBe(0);
  });

  it('selects first due work across channels before a same-channel backlog and prioritizes new bookings', async () => {
    const original = channelId;
    const first = await fixture('SCHEDULED', new Date(Date.now() - 180_000));
    await fixture('SCHEDULED', new Date(Date.now() - 120_000));
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Second synthetic channel',
          assignedMemberId: memberId,
          autoSyncEnabled: false,
        },
      })
    ).id;
    const sibling = await fixture('SCHEDULED', new Date(Date.now() - 60_000));
    const reader = lifecycle(db) as unknown as {
      findPublishCandidates(
        now: Date,
        limit: number,
      ): Promise<Array<{ id: string; telegramChannelId: string }>>;
    };
    const selected = await reader.findPublishCandidates(new Date(), 2);
    expect(selected.map((row) => row.id)).toEqual([
      first.row.id,
      sibling.row.id,
    ]);
    expect(new Set(selected.map((row) => row.telegramChannelId))).toEqual(
      new Set([original, channelId]),
    );
    await db.telegramPostBatchDelivery.update({
      where: { id: first.row.id },
      data: { status: 'FAILED', nextAttemptAt: new Date(0) },
    });
    expect((await reader.findPublishCandidates(new Date(), 1))[0].id).not.toBe(
      first.row.id,
    );
  });

  it('counts only confirmed outcomes and retains the failure budget for verification-only retries', async () => {
    const pending = await fixture();
    await db.telegramPostBatchDelivery.update({
      where: { id: pending.row.id },
      data: { attemptCount: 4 },
    });
    const runner = {
      run: jest
        .fn()
        .mockRejectedValue(new UnsettledPostBatchPublicationError()),
    };
    const result = await lifecycle(db, runner).processDueActions(
      50,
      'publication',
    );
    expect(result).toMatchObject({ considered: 1, published: 0, deleted: 0 });
    const row = await db.telegramPostBatchDelivery.findUniqueOrThrow({
      where: { id: pending.row.id },
    });
    expect(row).toMatchObject({
      status: 'FAILED',
      attemptCount: 4,
      claimOwner: null,
    });
    expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(
      Date.now() + 4 * 60_000,
    );
  });

  it('processes a newly due publication while another connection awaits remote batch deletion', async () => {
    const old = await fixture('PUBLISHED');
    const pending = await fixture();
    const entered = deferred<void>();
    const release = deferred<void>();
    const deletePublishedManagedPosts = jest.fn(
      async (input: {
        beforeRemoteMutation?: (
          tx?: Prisma.TransactionClient,
          ids?: string[],
        ) => Promise<void>;
      }) => {
        await input.beforeRemoteMutation?.(undefined, [old.managed.id]);
        entered.resolve();
        await release.promise;
        await db.telegramManagedPost.update({
          where: { id: old.managed.id },
          data: { telegramRemoteStatus: 'AUTO_DELETED' },
        });
        return { results: [{ postId: old.managed.id, success: true }] };
      },
    );
    const runner = {
      run: jest.fn(async (delivery: ClaimedPostBatchDelivery) => {
        const publishedAt = new Date();
        await other.telegramManagedPost.update({
          where: { id: delivery.managedPostId },
          data: {
            status: 'PUBLISHED',
            telegramRemoteStatus: 'PUBLISHED',
            telegramMessageIds: ['2'],
            publishedAt,
          },
        });
        return { held: true, value: { status: 'PUBLISHED', publishedAt } };
      }),
    };
    const deletion = lifecycle(
      db,
      {},
      { deletePublishedManagedPosts },
    ).processDueActions(50, 'maintenance');
    await Promise.race([
      entered.promise,
      deletion.then(() => {
        throw new Error('deletion did not start');
      }),
    ]);
    try {
      await expect(
        lifecycle(other, runner).processDueActions(50, 'publication'),
      ).resolves.toMatchObject({ published: 1, deleted: 0 });
      expect(runner.run).toHaveBeenCalledTimes(1);
      expect(
        await other.telegramPostBatchDelivery.findUniqueOrThrow({
          where: { id: pending.row.id },
        }),
      ).toMatchObject({ status: 'PUBLISHED' });
      expect(
        await other.telegramPostBatchDelivery.findUniqueOrThrow({
          where: { id: old.row.id },
        }),
      ).toMatchObject({ status: 'DELETING' });
    } finally {
      release.resolve();
      await deletion;
    }
    expect(
      await db.telegramPostBatchDelivery.findUniqueOrThrow({
        where: { id: old.row.id },
      }),
    ).toMatchObject({ status: 'DELETED' });
  });
});
