import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';

// Explicit opt-in only, as the other publication PostgreSQL suites.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
const HOUR = 3_600_000;

integration('Uncertain publication check horizon with PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let memberId: string;
  let channelId: string;
  const publication = { publishManagedPost: jest.fn() };
  const reconciler = { reconcileManagedPostIdentities: jest.fn() };
  let dispatcher: TelegramManagedPostDeliveryDispatcherService;

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Publication PostgreSQL tests require localhost');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await db.$connect();
  });
  afterAll(async () => db.$disconnect());

  beforeEach(async () => {
    jest.clearAllMocks();
    publication.publishManagedPost.mockResolvedValue({ status: 'PUBLISHED' });
    reconciler.reconcileManagedPostIdentities.mockResolvedValue({});
    const fixtureId = randomUUID();
    userId = (
      await db.user.create({
        data: {
          email: `unknown-horizon-${fixtureId}@example.invalid`,
          name: 'Unknown horizon fixture',
          passwordHash: 'unusable-test-fixture',
        },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({
        data: { name: `ZZ-362 horizon ${fixtureId}` },
      })
    ).id;
    memberId = (
      await db.workspaceMember.create({
        data: { workspaceId, userId, role: 'admin' },
      })
    ).id;
    channelId = (
      await db.telegramChannel.create({
        data: { workspaceId, title: 'ZZ-362', autoSyncEnabled: false },
      })
    ).id;
    dispatcher = new TelegramManagedPostDeliveryDispatcherService(
      db as never,
      publication as never,
      new TelegramManagedPostSendJournalService(db as never),
      { resolve: jest.fn().mockResolvedValue(reconciler) } as never,
    );
  });

  afterEach(async () => {
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
    expect(await db.telegramManagedPost.count({ where: { workspaceId } })).toBe(
      0,
    );
  });

  async function createPost(data: {
    status: 'SCHEDULED' | 'FAILED';
    scheduledAt: Date;
    deliveryNextAttemptAt?: Date | null;
    uncertainSince?: Date;
  }) {
    const { uncertainSince, ...post } = data;
    const { id } = await db.telegramManagedPost.create({
      data: {
        ...post,
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: memberId,
        title: 'ZZ-362',
        text: 'Integration fixture only',
        scheduleMode: 'LOCAL',
        deliveryAttemptCount: post.status === 'FAILED' ? 1 : 0,
      },
    });
    if (uncertainSince)
      await db.telegramManagedPostSendOperation.create({
        data: {
          postId: id,
          workspaceId,
          channelId,
          sourceType: 'BOT',
          sourceId: 'fixture-bot',
          ordinal: 0,
          payloadHash: 'fixture',
          status: 'UNKNOWN',
          startedAt: uncertainSince,
        },
      });
    return id;
  }

  const settled = async (ids: string[]) => {
    for (let i = 0; i < 200; i++) {
      const claimed = await db.telegramManagedPost.count({
        where: { id: { in: ids }, deliveryClaimOwner: { not: null } },
      });
      if (!claimed) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Dispatch did not settle');
  };

  // The real due query, narrowed so it never picks another suite's fixtures.
  const scoped = () => ({
    telegramManagedPost: {
      findMany: (args: { where: object }) =>
        db.telegramManagedPost.findMany({
          ...args,
          where: { ...args.where, workspaceId },
          select: { id: true, workspaceId: true, telegramChannelId: true },
          orderBy: { scheduledAt: 'asc' },
        }),
    },
  });

  const runDue = () =>
    new TelegramManagedPostReconciliationService(
      scoped() as never,
      {} as never,
      {} as never,
      {} as never,
      { isProductionDeliveryRuntime: () => true } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      dispatcher,
    ).publishDueLocallyScheduledManagedPosts();

  it('drops expired uncertain posts so they cannot displace a fresh one', async () => {
    const now = Date.now();
    const stale: string[] = [];
    for (let i = 0; i < 25; i++)
      stale.push(
        await createPost({
          status: 'FAILED',
          scheduledAt: new Date(now - 48 * HOUR),
          deliveryNextAttemptAt: new Date(now - 60_000),
          uncertainSince: new Date(now - 48 * HOUR),
        }),
      );
    const fresh = await createPost({
      status: 'SCHEDULED',
      scheduledAt: new Date(now - 1000),
    });

    // The legacy five-minute loop gets one last check, then stops.
    await runDue();
    await settled(stale);
    const rows = await db.telegramManagedPost.findMany({
      where: { id: { in: stale } },
    });
    expect(rows.every((row) => row.status === 'FAILED')).toBe(true);
    expect(rows.every((row) => row.deliveryNextAttemptAt === null)).toBe(true);
    expect(rows[0].lastError).toContain('after 24 hours');

    await runDue();
    await settled([fresh]);
    expect(publication.publishManagedPost).toHaveBeenCalledWith(
      workspaceId,
      channelId,
      fresh,
    );
    expect(reconciler.reconcileManagedPostIdentities).toHaveBeenCalledTimes(25);

    // Direct re-admission (VP lifecycle) does not restart the checks either.
    await expect(
      dispatcher.dispatch({
        id: stale[0],
        workspaceId,
        telegramChannelId: channelId,
      }),
    ).rejects.toThrow('after 24 hours');
  });
});
