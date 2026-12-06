import { TelegramSourceType } from '@prisma/client';
import {
  AmbiguousPostBatchPublicationError,
  TelegramPostBatchPublicationRunnerService,
  UnsettledPostBatchPublicationError,
} from './telegram-post-batch-publication-runner.service';
import { DeferredManagedPostSendError } from './telegram-managed-post-send-journal.service';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';

describe('TelegramPostBatchPublicationRunnerService', () => {
  const now = new Date();
  const managed = {
    status: 'SCHEDULED',
    publishedAt: null,
    updatedAt: now,
    sourceType: null,
    text: 'Post text',
    buttonRows: [],
    telegramMessageIds: [],
    lastError: null,
    deliveryClaimOwner: null,
  };
  const delivery = {
    id: 'delivery-1',
    batchId: 'batch-1',
    workspaceId: 'workspace-1',
    telegramChannelId: 'channel-1',
    managedPostId: 'post-1',
    scheduledAt: now,
    deleteAfterHours: 24,
    longTextMode: 'IMAGES_THEN_TEXT',
    attemptCount: 1,
    claimOwner: 'owner-1',
    managedPost: managed,
  };

  function setup() {
    const tx = {
      $queryRaw: jest.fn((query: TemplateStringsArray) =>
        Promise.resolve(
          query.join('').includes('WITH clock')
            ? [{ now, claimExpiresAt: new Date(now.getTime() + 60_000) }]
            : [{ id: delivery.id }],
        ),
      ),
      telegramManagedPost: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest
          .fn()
          .mockResolvedValue({ status: 'SCHEDULED', updatedAt: now }),
      },
      telegramManagedPostSendOperation: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (client: typeof tx) => Promise<unknown>) =>
        work(tx),
      ),
      telegramManagedPost: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(managed)
          .mockResolvedValue({ status: 'PUBLISHED', publishedAt: now }),
      },
      telegramManagedPostSendOperation: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const publication = {
      publishBatchManagedPost: jest.fn().mockResolvedValue(undefined),
    };
    const sourceAccess = {
      sourcesForChannel: jest.fn().mockResolvedValue([
        {
          sourceId: 'priority',
          sourceType: 'MTPROTO',
          permissions: { canPostMessages: true, canDeleteMessages: true },
        },
        {
          sourceId: 'bot',
          sourceType: 'BOT',
          permissions: { canPostMessages: true, canDeleteMessages: true },
        },
      ]),
    };
    const lease = {
      runWithClaims: jest.fn(
        async (
          rows: unknown[],
          _status: string,
          work: (held: unknown[]) => Promise<unknown>,
        ) => ({ held: true, value: await work(rows) }),
      ),
    };
    return {
      service: new TelegramPostBatchPublicationRunnerService(
        prisma as never,
        publication as never,
        sourceAccess as never,
        lease as never,
      ),
      tx,
      prisma,
      publication,
      sourceAccess,
      lease,
    };
  }

  it('reads current journal and binds the exact live claim and source before sending', async () => {
    const h = setup();
    h.publication.publishBatchManagedPost.mockImplementation(() => {
      expect(managedPostDeliveryContext.getStore()).toMatchObject({
        postId: delivery.managedPostId,
        owner: delivery.claimOwner,
        batch: {
          id: delivery.id,
          sourceId: 'priority',
          sourceType: TelegramSourceType.MTPROTO,
        },
      });
      return Promise.resolve(undefined);
    });
    await expect(
      h.service.run(delivery as never, new Map()),
    ).resolves.toMatchObject({ held: true, value: { status: 'PUBLISHED' } });
    expect(h.tx.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PUBLISHING',
          deliveryClaimOwner: delivery.claimOwner,
          sourceId: 'priority',
          lastError: 'POST_BATCH_JOURNALED_SIDE_EFFECT_PENDING',
        }) as object,
      }),
    );
    expect(h.publication.publishBatchManagedPost).toHaveBeenCalledTimes(1);
  });

  it('never resends an old marker when its immutable journal is empty', async () => {
    const h = setup();
    h.prisma.telegramManagedPost.findFirst.mockReset().mockResolvedValue({
      ...managed,
      status: 'FAILED',
      lastError: 'POST_BATCH_REMOTE_SIDE_EFFECT_PENDING',
    });
    await expect(
      h.service.run(delivery as never, new Map()),
    ).rejects.toBeInstanceOf(AmbiguousPostBatchPublicationError);
    expect(h.publication.publishBatchManagedPost).not.toHaveBeenCalled();
  });

  it('does not issue a remote send when the live journal is STARTED or UNKNOWN', async () => {
    const h = setup();
    h.prisma.telegramManagedPostSendOperation.findMany.mockResolvedValue([
      {
        id: 'op',
        status: 'UNKNOWN',
        sourceId: 'bot',
        sourceType: 'BOT',
        retryAt: null,
      },
    ]);
    await expect(
      h.service.run(delivery as never, new Map()),
    ).rejects.toBeInstanceOf(UnsettledPostBatchPublicationError);
    expect(h.sourceAccess.sourcesForChannel).not.toHaveBeenCalled();
    expect(h.publication.publishBatchManagedPost).not.toHaveBeenCalled();
  });

  it('pins the existing acknowledged journal sender, even if another source now has priority', async () => {
    const h = setup();
    const journal = [
      {
        id: 'op',
        status: 'ACKED',
        sourceId: 'bot',
        sourceType: 'BOT',
        retryAt: null,
      },
    ];
    h.prisma.telegramManagedPostSendOperation.findMany.mockResolvedValue(
      journal,
    );
    h.tx.telegramManagedPostSendOperation.findMany.mockResolvedValue(journal);
    h.publication.publishBatchManagedPost.mockImplementation(() => {
      expect(managedPostDeliveryContext.getStore()?.batch?.sourceId).toBe(
        'bot',
      );
      return Promise.resolve(undefined);
    });
    await h.service.run(delivery as never, new Map());
    expect(h.tx.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sourceId: 'bot',
          sourceType: 'BOT',
        }) as object,
      }),
    );
  });

  it('does not switch away from a pinned source after its posting capability is lost', async () => {
    const h = setup();
    h.prisma.telegramManagedPostSendOperation.findMany.mockResolvedValue([
      {
        id: 'op',
        status: 'ACKED',
        sourceId: 'bot',
        sourceType: 'BOT',
        retryAt: null,
      },
    ]);
    h.sourceAccess.sourcesForChannel.mockResolvedValue([
      {
        sourceId: 'priority',
        sourceType: 'MTPROTO',
        permissions: { canPostMessages: true, canDeleteMessages: true },
      },
      {
        sourceId: 'bot',
        sourceType: 'BOT',
        permissions: { canPostMessages: false, canDeleteMessages: true },
      },
    ]);
    await expect(
      h.service.run(delivery as never, new Map()),
    ).rejects.toBeInstanceOf(UnsettledPostBatchPublicationError);
    expect(h.publication.publishBatchManagedPost).not.toHaveBeenCalled();
  });

  it('does not send or bind a late source preflight after its claim has expired', async () => {
    const h = setup();
    h.tx.$queryRaw.mockImplementation(() => Promise.resolve([]));
    await expect(h.service.run(delivery as never, new Map())).resolves.toEqual({
      held: false,
    });
    expect(h.tx.telegramManagedPost.updateMany).not.toHaveBeenCalled();
    expect(h.publication.publishBatchManagedPost).not.toHaveBeenCalled();
  });

  it('bounds stalled source preflight and prevents the late result from marking or sending', async () => {
    jest.useFakeTimers();
    try {
      const h = setup();
      let release!: (value: unknown[]) => void;
      let entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      h.sourceAccess.sourcesForChannel.mockImplementation(() => {
        entered();
        return new Promise<unknown[]>((resolve) => {
          release = resolve;
        });
      });
      const running = h.service.run(delivery as never, new Map());
      const rejected = expect(running).rejects.toThrow('deadline exceeded');
      await started;
      await jest.advanceTimersByTimeAsync(30_001);
      await rejected;
      release([]);
      await Promise.resolve();
      await Promise.resolve();
      expect(h.tx.telegramManagedPost.updateMany).not.toHaveBeenCalled();
      expect(h.publication.publishBatchManagedPost).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
  it.each(['STARTED', 'UNKNOWN', 'ACKED', 'BLOCKED', 'REJECTED'] as const)(
    'classifies a wrapped publisher failure from the persisted %s journal at the failure boundary',
    async (status) => {
      const h = setup();
      const retryAt = new Date(Date.now() + 90_000);
      h.publication.publishBatchManagedPost.mockImplementationOnce(() => {
        h.prisma.telegramManagedPostSendOperation.findMany.mockResolvedValue([
          {
            id: 'remote-operation',
            status,
            sourceId: 'priority',
            sourceType: 'MTPROTO',
            retryAt: status === 'REJECTED' ? retryAt : null,
            messageIds: status === 'ACKED' ? ['1'] : [],
          },
        ]);
        return Promise.reject(
          new Error('HTTP wrapper hid the original Telegram error'),
        );
      });
      const run = h.service.run(
        { ...delivery, attemptCount: 5 } as never,
        new Map(),
      );
      if (status === 'BLOCKED' || status === 'REJECTED') {
        await expect(run).rejects.toBeInstanceOf(DeferredManagedPostSendError);
        await expect(run).rejects.toMatchObject({
          retryAt: status === 'REJECTED' ? retryAt : null,
        });
      } else
        await expect(run).rejects.toBeInstanceOf(
          UnsettledPostBatchPublicationError,
        );
    },
  );

  it('keeps the final nominal attempt recoverable when the deadline expires after the effect boundary', async () => {
    jest.useFakeTimers();
    const h = setup();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    h.publication.publishBatchManagedPost.mockImplementationOnce(() => {
      entered();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    try {
      const run = h.service.run(
        { ...delivery, attemptCount: 5 } as never,
        new Map(),
      );
      const rejected = expect(run).rejects.toBeInstanceOf(
        UnsettledPostBatchPublicationError,
      );
      await started;
      await jest.advanceTimersByTimeAsync(30_001);
      await rejected;
      release();
      await jest.advanceTimersByTimeAsync(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
