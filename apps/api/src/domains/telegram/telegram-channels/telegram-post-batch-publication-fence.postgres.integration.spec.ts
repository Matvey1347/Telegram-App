import { randomUUID, randomInt } from 'node:crypto';
import { PrismaClient, TelegramSourceType } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  assertLivePostBatchClaim,
  PostBatchClaimLost,
  TelegramPostBatchClaimLeaseService,
} from './telegram-post-batch-claim-lease.service';
import {
  TelegramPostBatchPublicationRunnerService,
  UnsettledPostBatchPublicationError,
} from './telegram-post-batch-publication-runner.service';
import { TelegramPostBatchLifecycleService } from './telegram-post-batch-lifecycle.service';
import { claimPostBatchDelivery } from './telegram-post-batch-claim.store';
import type { ClaimedPostBatchDelivery } from './telegram-post-batch-lifecycle.utils';
import {
  assertManagedPostBatchPublicationProjection,
  managedPostDeliveryContext,
} from './telegram-managed-post-delivery-context';
import {
  managedPostSendPayloadHash,
  TelegramManagedPostSendJournalService,
} from './telegram-managed-post-send-journal.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Post batch effect fencing on PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let channelId: string;
  let postId: string;
  let deliveryId: string;
  let batchId: string;
  let owner: string;
  let expiresAt: Date;
  let scheduledAt: Date;

  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error(
        'An explicit local PostgreSQL test database is required.',
      );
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
    userId = (
      await db.user.create({
        data: {
          email: `batch-fence-${key}@example.invalid`,
          name: key,
          passwordHash: 'fixture',
        },
      })
    ).id;
    workspaceId = (await db.workspace.create({ data: { name: key } })).id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'owner' },
    });
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: key,
          assignedMemberId: member.id,
          autoSyncEnabled: false,
        },
      })
    ).id;
    const batch = await db.telegramPostBatch.create({
      data: {
        workspaceId,
        createdByMemberId: member.id,
        title: key,
        status: 'ACTIVE',
        channelIds: [channelId],
      },
    });
    batchId = batch.id;
    const logical = await db.telegramPostBatchPost.create({
      data: { workspaceId, batchId, title: key, text: key, position: 0 },
    });
    scheduledAt = new Date(Date.now() - 1_000);
    postId = (
      await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          assignedMemberId: member.id,
          title: key,
          text: key,
          status: 'SCHEDULED',
          scheduleMode: 'BATCH',
          scheduledAt,
        },
      })
    ).id;
    owner = randomUUID();
    expiresAt = new Date(Date.now() + 60_000);
    deliveryId = (
      await db.telegramPostBatchDelivery.create({
        data: {
          workspaceId,
          batchId,
          batchPostId: logical.id,
          telegramChannelId: channelId,
          managedPostId: postId,
          action: 'SCHEDULE',
          scheduledAt,
          status: 'PUBLISHING',
          claimOwner: owner,
          claimExpiresAt: expiresAt,
          nextAttemptAt: scheduledAt,
        },
      })
    ).id;
  });

  afterEach(async () => {
    if (workspaceId) {
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.telegramPostBatch.deleteMany({ where: { workspaceId } });
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userId) await db.user.deleteMany({ where: { id: userId } });
  });
  afterAll(async () => Promise.all([db?.$disconnect(), second?.$disconnect()]));

  const row = () => ({ id: deliveryId, workspaceId, claimOwner: owner });

  async function takeover(newOwner: string, bind = false) {
    const nextExpiry = new Date(Date.now() + 60_000);
    await second.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "TelegramPostBatchDelivery" WHERE "id" = ${deliveryId} FOR UPDATE`;
      await tx.telegramPostBatchDelivery.update({
        where: { id: deliveryId },
        data: { claimOwner: newOwner, claimExpiresAt: nextExpiry },
      });
      if (bind)
        await tx.telegramManagedPost.update({
          where: { id: postId },
          data: {
            deliveryClaimOwner: newOwner,
            deliveryClaimExpiresAt: nextExpiry,
          },
        });
    });
  }

  it('rechecks the token and DB clock after the row lock and refuses late renewal', async () => {
    let locked!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const winner = randomUUID();
    const competing = second.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "TelegramPostBatchDelivery" WHERE "id" = ${deliveryId} FOR UPDATE`;
      locked();
      await gate;
      await tx.telegramPostBatchDelivery.update({
        where: { id: deliveryId },
        data: {
          claimOwner: winner,
          claimExpiresAt: new Date(Date.now() + 60_000),
        },
      });
    });
    await entered;
    const service = new TelegramPostBatchClaimLeaseService(db as never);
    const work = jest.fn();
    const stale = service.runWithClaims([row()], 'PUBLISHING', work);
    release();
    await competing;
    await expect(stale).resolves.toEqual({ held: false });
    expect(work).not.toHaveBeenCalled();
    expect(
      (
        await db.telegramPostBatchDelivery.findUniqueOrThrow({
          where: { id: deliveryId },
        })
      ).claimOwner,
    ).toBe(winner);
    await second.telegramPostBatchDelivery.update({
      where: { id: deliveryId },
      data: { claimExpiresAt: new Date(Date.now() - 1000) },
    });
    await expect(
      db.$transaction((tx) =>
        assertLivePostBatchClaim(
          tx,
          { ...row(), claimOwner: winner },
          'PUBLISHING',
        ),
      ),
    ).rejects.toBeInstanceOf(PostBatchClaimLost);
  });

  it('fences an old source lookup resumed after claim takeover before binding or sending', async () => {
    let entered!: () => void;
    let release!: (value: unknown[]) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const source = {
      sourcesForChannel: jest.fn(() => {
        entered();
        return new Promise<unknown[]>((resolve) => {
          release = resolve;
        });
      }),
    };
    const publication = { publishBatchManagedPost: jest.fn() };
    const runner = new TelegramPostBatchPublicationRunnerService(
      db as never,
      publication as never,
      source as never,
      new TelegramPostBatchClaimLeaseService(db as never),
    );
    const delivery = await db.telegramPostBatchDelivery.findUniqueOrThrow({
      where: { id: deliveryId },
      include: { managedPost: true },
    });
    const running = runner.run(delivery as never, new Map());
    await started;
    await takeover(randomUUID());
    release([
      {
        sourceId: 'fixture-source',
        sourceType: 'MTPROTO',
        permissions: { canPostMessages: true, canDeleteMessages: true },
      },
    ]);
    await expect(running).resolves.toEqual({ held: false });
    expect(publication.publishBatchManagedPost).not.toHaveBeenCalled();
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        })
      ).status,
    ).toBe('SCHEDULED');
  });

  it('recovers an already projected batch publication even after immediate publisher clears scheduleMode', async () => {
    const messageId = String(randomInt(10, 99_999));
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        status: 'PUBLISHED',
        scheduleMode: null,
        telegramRemoteStatus: 'PUBLISHED',
        telegramMessageIds: [messageId],
        publishedAt: scheduledAt,
      },
    });
    const publication = { publishBatchManagedPost: jest.fn() };
    const source = { sourcesForChannel: jest.fn() };
    const runner = new TelegramPostBatchPublicationRunnerService(
      db as never,
      publication as never,
      source as never,
      new TelegramPostBatchClaimLeaseService(db as never),
    );
    const delivery = await db.telegramPostBatchDelivery.findUniqueOrThrow({
      where: { id: deliveryId },
      include: { managedPost: true },
    });
    await expect(
      runner.run(delivery as never, new Map()),
    ).resolves.toMatchObject({ held: true, value: { status: 'PUBLISHED' } });
    expect(source.sourcesForChannel).not.toHaveBeenCalled();
    expect(publication.publishBatchManagedPost).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'retains a late ACK and only the successor projects it without another send (final attempt timeout=%s)',
    async (finalAttemptTimeout) => {
      const sourceId = 'fixture-bot';
      if (finalAttemptTimeout)
        await db.telegramPostBatchDelivery.update({
          where: { id: deliveryId },
          data: { attemptCount: 5 },
        });
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: {
          status: 'PUBLISHING',
          sourceType: 'BOT',
          sourceId,
          deliveryClaimOwner: owner,
          deliveryClaimExpiresAt: expiresAt,
        },
      });
      const context = (token: string) => ({
        postId,
        owner: token,
        signal: new AbortController().signal,
        batch: {
          id: deliveryId,
          workspaceId,
          channelId,
          claimOwner: token,
          sourceId,
          sourceType: TelegramSourceType.BOT,
        },
      });
      const journal = new TelegramManagedPostSendJournalService(db as never);
      const input = {
        postId,
        workspaceId,
        channelId,
        sourceType: TelegramSourceType.BOT,
        sourceId,
        ordinal: 0,
        payloadHash: managedPostSendPayloadHash({ text: 'fixture' }),
      };
      let entered!: () => void;
      let release!: (messageId: string) => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const remote = jest.fn(() => {
        entered();
        return new Promise<string>((resolve) => {
          release = resolve;
        });
      });
      const sending = managedPostDeliveryContext.run(context(owner), () =>
        journal.runOperation(input, remote, (id) => [id]),
      );
      await started;
      let newOwner = randomUUID();
      if (finalAttemptTimeout) {
        const delivery = await db.telegramPostBatchDelivery.findUniqueOrThrow({
          where: { id: deliveryId },
          include: { managedPost: true },
        });
        const lifecycle = new TelegramPostBatchLifecycleService(
          db as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
        ) as unknown as {
          markFailure(
            delivery: ClaimedPostBatchDelivery,
            error: unknown,
            status: 'FAILED',
          ): Promise<{ count: number }>;
        };
        await expect(
          lifecycle.markFailure(
            delivery as unknown as ClaimedPostBatchDelivery,
            new UnsettledPostBatchPublicationError(),
            'FAILED',
          ),
        ).resolves.toEqual({ count: 1 });
        const failed = await db.telegramPostBatchDelivery.findUniqueOrThrow({
          where: { id: deliveryId },
        });
        expect(failed.status).toBe('FAILED');
        expect(failed.attemptCount).toBe(4);
        expect(failed.nextAttemptAt).toBeInstanceOf(Date);
        // Advance only the persisted next-attempt time; the remote ACK can
        // arrive after the timed-out fifth attempt has relinquished metadata.
        await db.telegramPostBatchDelivery.update({
          where: { id: deliveryId },
          data: { nextAttemptAt: new Date(0) },
        });
        const claim = await claimPostBatchDelivery(
          second,
          deliveryId,
          'PUBLISHING',
        );
        if (!claim) throw new Error('missing recovery claim');
        newOwner = claim.claimOwner as typeof newOwner;
        const next = await second.telegramPostBatchDelivery.findUniqueOrThrow({
          where: { id: deliveryId },
        });
        await second.telegramManagedPost.update({
          where: { id: postId },
          data: {
            deliveryClaimOwner: newOwner,
            deliveryClaimExpiresAt: next.claimExpiresAt,
          },
        });
      } else await takeover(newOwner, true);
      const messageId = String(randomInt(10, 99999));
      release(messageId);
      await expect(sending).resolves.toEqual([messageId]);
      expect(
        await db.telegramManagedPostSendOperation.findFirstOrThrow({
          where: { postId },
        }),
      ).toMatchObject({ status: 'ACKED', messageIds: [messageId] });
      await expect(
        managedPostDeliveryContext.run(context(owner), () =>
          db.$transaction((tx) =>
            assertManagedPostBatchPublicationProjection(tx, postId, [
              messageId,
            ]),
          ),
        ),
      ).rejects.toBeInstanceOf(PostBatchClaimLost);
      await expect(
        managedPostDeliveryContext.run(context(newOwner), () =>
          journal.runOperation(input, remote, (id) => [id]),
        ),
      ).resolves.toEqual([messageId]);
      expect(remote).toHaveBeenCalledTimes(1);
      await expect(
        managedPostDeliveryContext.run(context(newOwner), () =>
          db.$transaction((tx) =>
            assertManagedPostBatchPublicationProjection(tx, postId, [
              messageId,
            ]),
          ),
        ),
      ).resolves.toBeUndefined();
      await expect(
        managedPostDeliveryContext.run(context(newOwner), () =>
          db.$transaction((tx) =>
            assertManagedPostBatchPublicationProjection(tx, postId, ['999999']),
          ),
        ),
      ).rejects.toThrow('complete message plan');
      expect(
        (
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: postId },
          })
        ).deliveryClaimOwner,
      ).toBe(newOwner);
    },
  );
});
