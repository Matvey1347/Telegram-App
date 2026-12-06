/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- focused Prisma test double */
import { TelegramPostBatchLifecycleService } from './telegram-post-batch-lifecycle.service';
import {
  assertLivePostBatchClaim,
  PostBatchClaimLost,
} from './telegram-post-batch-claim-lease.service';
import { UnsettledPostBatchPublicationError } from './telegram-post-batch-publication-runner.service';
import { runPostBatchByChannel } from './telegram-post-batch-lifecycle.utils';
jest.mock('./telegram-post-batch-claim-lease.service', () => ({
  ...jest.requireActual<
    typeof import('./telegram-post-batch-claim-lease.service')
  >('./telegram-post-batch-claim-lease.service'),
  assertLivePostBatchClaim: jest.fn(),
}));

describe('TelegramPostBatchLifecycleService', () => {
  beforeEach(() =>
    jest.mocked(assertLivePostBatchClaim).mockResolvedValue({
      now: new Date(),
      claimExpiresAt: new Date(Date.now() + 300_000),
    }),
  );
  const publishedAt = new Date('2026-09-14T10:00:00.000Z');
  const delivery = {
    id: 'delivery-1',
    batchId: 'batch-1',
    workspaceId: 'workspace-1',
    telegramChannelId: 'channel-1',
    managedPostId: 'managed-1',
    scheduledAt: publishedAt,
    deleteAfterHours: 48,
    longTextMode: 'IMAGES_THEN_TEXT',
    attemptCount: 1,
    claimOwner: 'owner-current',
    managedPost: {
      status: 'PUBLISHED',
      publishedAt,
      telegramRemoteStatus: 'PUBLISHED',
      telegramMessageIds: ['101'],
      text: 'Text',
      buttonRows: [],
      sourceType: null,
      lastError: null,
    },
  };

  function setup() {
    const prisma = {
      telegramPostBatchDelivery: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn(),
      },
      telegramManagedPost: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue({
          status: 'PUBLISHED',
          publishedAt,
        }),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(
      (work: (client: typeof prisma) => Promise<unknown>) => work(prisma),
    );
    const publicationRunner = { run: jest.fn() };
    const batchStatus = {
      refresh: jest.fn(),
      refreshMany: jest.fn(),
      repairTerminalBatches: jest.fn(),
    };
    const claimLease = {
      runWithClaims: jest.fn(
        async (
          rows: unknown[],
          _status: string,
          work: (held: unknown[]) => Promise<unknown>,
        ) => ({ held: true, value: await work(rows) }),
      ),
    };
    const service = new TelegramPostBatchLifecycleService(
      prisma as never,
      { deletePublishedManagedPosts: jest.fn() } as never,
      { nextDueAt: jest.fn() } as never,
      batchStatus as never,
      claimLease as never,
      publicationRunner as never,
    );
    return {
      service,
      prisma,
      publicationRunner,
      batchStatus,
      claimLease,
    };
  }

  it('reconciles a crash after Telegram publish without sending a duplicate', async () => {
    const { service, prisma, publicationRunner } = setup();

    publicationRunner.run.mockResolvedValue({
      held: true,
      value: { status: 'PUBLISHED', publishedAt },
    });
    await (
      service as never as {
        publish(row: typeof delivery, now: Date): Promise<void>;
      }
    ).publish(delivery, new Date('2026-09-14T10:01:00.000Z'));

    expect(publicationRunner.run).toHaveBeenCalledTimes(1);
    expect(prisma.telegramPostBatchDelivery.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'delivery-1',
        status: 'PUBLISHING',
        claimOwner: 'owner-current',
      },
      data: expect.objectContaining({
        status: 'PUBLISHED',
        publishedAt,
        deleteAt: new Date('2026-09-16T10:00:00.000Z'),
      }),
    });
  });

  it('orders claimed rows by schedule, source-post position, and id', async () => {
    const { service, prisma } = setup();
    prisma.telegramPostBatchDelivery.findMany.mockResolvedValue([]);

    await (
      service as never as {
        claimedRows(ids: string[], owner: string): Promise<unknown>;
      }
    ).claimedRows(['delivery-2', 'delivery-1'], 'owner-current');

    expect(prisma.telegramPostBatchDelivery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [
          { scheduledAt: 'asc' },
          { batchPost: { position: 'asc' } },
          { id: 'asc' },
        ],
      }),
    );
  });

  it('does not let an expired claim owner overwrite a takeover', async () => {
    const { service, prisma } = setup();
    prisma.telegramPostBatchDelivery.updateMany.mockResolvedValue({ count: 0 });

    await (
      service as never as {
        markPublished(
          row: typeof delivery,
          at: Date,
          hours: number,
        ): Promise<unknown>;
      }
    ).markPublished(delivery, publishedAt, 48);

    expect(prisma.telegramPostBatchDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ claimOwner: 'owner-current' }),
      }),
    );
  });

  it('durably commits a final delivery mark for aggregate repair after a crash', async () => {
    const { service, prisma, batchStatus } = setup();
    const tx = {
      telegramPostBatchDelivery: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramManagedPost: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma.$transaction.mockImplementation(
      (work: (client: typeof tx) => Promise<unknown>) => work(tx),
    );

    await (
      service as never as {
        markPublished(
          row: typeof delivery,
          at: Date,
          hours: null,
        ): Promise<unknown>;
      }
    ).markPublished(delivery, publishedAt, null);

    expect(tx.telegramPostBatchDelivery.updateMany).toHaveBeenCalled();
    expect(batchStatus.refresh).not.toHaveBeenCalled();
  });

  it('reuses one source cache for publications within one run', async () => {
    const { service, publicationRunner } = setup();
    const first = {
      ...delivery,
      id: 'delivery-1',
      managedPostId: 'managed-1',
      managedPost: {
        ...delivery.managedPost,
        status: 'DRAFT',
      },
    };
    const second = {
      ...first,
      id: 'delivery-2',
      managedPostId: 'managed-2',
    };
    const sourceCache = new Map();
    const publish = (
      service as never as {
        publish(
          row: typeof first,
          now: Date,
          cache: Map<string, Promise<unknown>>,
        ): Promise<void>;
      }
    ).publish.bind(service);

    await publish(first, publishedAt, sourceCache);
    await publish(second, publishedAt, sourceCache);

    expect(publicationRunner.run).toHaveBeenCalledTimes(2);
    expect(publicationRunner.run.mock.calls[0][1]).toBe(
      publicationRunner.run.mock.calls[1][1],
    );
  });

  it('skips Telegram publication when the claim cannot be renewed', async () => {
    const { service, prisma, publicationRunner } = setup();
    publicationRunner.run.mockResolvedValue({
      held: false,
      value: undefined,
    });
    const pending = {
      ...delivery,
      managedPost: { ...delivery.managedPost, status: 'DRAFT' },
    };

    await (
      service as never as {
        publish(row: typeof pending, now: Date): Promise<void>;
      }
    ).publish(pending, publishedAt);

    expect(prisma.telegramPostBatchDelivery.updateMany).not.toHaveBeenCalled();
  });

  it('marks the managed post failed with a terminal delivery failure', async () => {
    const { service, prisma } = setup();
    const terminal = { ...delivery, attemptCount: 5 };
    const tx = {
      telegramPostBatchDelivery: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramManagedPost: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma.$transaction.mockImplementation(
      (work: (client: typeof tx) => Promise<unknown>) => work(tx),
    );

    await (
      service as never as {
        markFailure(
          row: typeof terminal,
          error: Error,
          status: 'FAILED',
        ): Promise<unknown>;
      }
    ).markFailure(terminal, new Error('No delete source'), 'FAILED');

    expect(tx.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ scheduleMode: 'BATCH' }),
        data: { status: 'FAILED', lastError: 'No delete source' },
      }),
    );
  });
  it('does not let a stalled batch deletion gate a newly due publication', async () => {
    const { service } = setup();
    const methods = service as unknown as {
      findPublishCandidates(
        now: Date,
        limit: number,
      ): Promise<Array<typeof delivery>>;
      claimOne(id: string, status: string): Promise<typeof delivery>;
      claimDeletion(now: Date, limit: number): Promise<Array<typeof delivery>>;
      publish(row: typeof delivery, now: Date): Promise<unknown>;
      remove(rows: Array<typeof delivery>, now: Date): Promise<unknown>;
    };
    const claimPublish = jest
      .spyOn(methods, 'findPublishCandidates')
      .mockResolvedValue([delivery]);
    jest.spyOn(methods, 'claimOne').mockResolvedValue(delivery);
    const claimDeletion = jest
      .spyOn(methods, 'claimDeletion')
      .mockResolvedValue([delivery]);
    const publish = jest.spyOn(methods, 'publish').mockResolvedValue(true);
    let entered!: () => void;
    let release!: () => void;
    const deletionStarted = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const deletionPending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const remove = jest
      .spyOn(methods, 'remove')
      .mockImplementation(async (rows) => {
        if (!rows.length) return 0;
        entered();
        await deletionPending;
        return rows.length;
      });
    const maintenance = service.processDueActions(50, 'maintenance');
    await deletionStarted;
    try {
      await expect(
        service.processDueActions(50, 'publication'),
      ).resolves.toMatchObject({ published: 1, deleted: 0 });
      expect(claimPublish).toHaveBeenCalledTimes(1);
      expect(claimDeletion).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(remove.mock.calls.filter(([rows]) => rows.length)).toHaveLength(1);
    } finally {
      release();
      await maintenance;
    }
  });
  it('does not write the outcome even without takeover once the database lease expired', async () => {
    const { service, prisma } = setup();
    jest
      .mocked(assertLivePostBatchClaim)
      .mockRejectedValueOnce(new PostBatchClaimLost());
    await (
      service as unknown as {
        markPublished(
          row: typeof delivery,
          at: Date,
          hours: number,
        ): Promise<unknown>;
      }
    ).markPublished(delivery, publishedAt, 24);
    expect(prisma.telegramPostBatchDelivery.updateMany).not.toHaveBeenCalled();
    expect(prisma.telegramManagedPost.updateMany).not.toHaveBeenCalled();
  });

  it('reuses released channel capacity while another channel is stalled', async () => {
    const channels = Array.from({ length: 6 }, (_, index) => ({
      telegramChannelId: `channel-${index}`,
    }));
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let sixth!: () => void;
    const sixthStarted = new Promise<void>((resolve) => {
      sixth = resolve;
    });
    const run = runPostBatchByChannel(channels, 5, async (row) => {
      if (row.telegramChannelId === 'channel-0') await blocked;
      if (row.telegramChannelId === 'channel-5') sixth();
    });
    try {
      await sixthStarted;
    } finally {
      release();
      await run;
    }
  });
  it('does not start a late batch claim after the bounded admission window', async () => {
    jest.useFakeTimers();
    const { service } = setup();
    const methods = service as unknown as {
      findPublishCandidates(
        now: Date,
        limit: number,
      ): Promise<Array<typeof delivery>>;
      claimOne(id: string, status: string): Promise<typeof delivery>;
      publish(row: typeof delivery, now: Date): Promise<unknown>;
    };
    jest.spyOn(methods, 'findPublishCandidates').mockResolvedValue([delivery]);
    let late!: (row: typeof delivery) => void;
    jest.spyOn(methods, 'claimOne').mockImplementation(
      () =>
        new Promise((resolve) => {
          late = resolve;
        }),
    );
    const publish = jest.spyOn(methods, 'publish').mockResolvedValue(undefined);
    try {
      const run = service.processDueActions(50, 'publication');
      await jest.advanceTimersByTimeAsync(5_000);
      await expect(run).resolves.toMatchObject({ published: 0 });
      late(delivery);
      await jest.advanceTimersByTimeAsync(0);
      expect(publish).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
  it('does not report a projected publication with unsettled durable journal as success', async () => {
    const { service, prisma, publicationRunner } = setup();
    publicationRunner.run.mockRejectedValue(
      new UnsettledPostBatchPublicationError(),
    );
    await (
      service as unknown as {
        publish(row: typeof delivery, now: Date): Promise<void>;
      }
    ).publish(delivery, publishedAt);
    expect(prisma.telegramPostBatchDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          nextAttemptAt: expect.any(Date),
          attemptCount: { decrement: 1 },
        }),
      }),
    );
    expect(
      prisma.telegramPostBatchDelivery.updateMany,
    ).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PUBLISHED' }),
      }),
    );
  });
});
