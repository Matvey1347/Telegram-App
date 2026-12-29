import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';
import {
  assertManagedPostDeliveryActive,
  managedPostDeliveryContext,
} from './telegram-managed-post-delivery-context';

const post = {
  id: 'post',
  workspaceId: 'workspace',
  telegramChannelId: 'channel',
};
const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
function setup(state = 'READY') {
  const alerts = { notify: jest.fn().mockResolvedValue(undefined) };
  const prisma = {
    telegramManagedPost: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue({ status: 'FAILED' }),
      count: jest.fn().mockResolvedValue(1),
    },
  };
  const publication = {
    publishManagedPost: jest.fn().mockResolvedValue({ status: 'PUBLISHED' }),
  };
  const journal = {
    summarise: jest
      .fn()
      .mockResolvedValue({ state, retryAt: null, since: new Date() }),
    refusedSenders: jest.fn().mockResolvedValue(['BOT:primary']),
    rateLimitedSenders: jest
      .fn()
      .mockResolvedValue({ senders: [], pauseMs: 0 }),
    tokenRateLimitedElsewhere: jest.fn().mockResolvedValue(true),
    channelSlotFree: jest.fn().mockResolvedValue(true),
  };
  const reconciliation = {
    reconcileManagedPostIdentities: jest.fn().mockResolvedValue({}),
  };
  const moduleRef = { resolve: jest.fn().mockResolvedValue(reconciliation) };
  const service = new TelegramManagedPostDeliveryDispatcherService(
    prisma as never,
    publication as never,
    journal as never,
    moduleRef as never,
    alerts as never,
  );
  return { prisma, publication, journal, reconciliation, alerts, service };
}

type Row = Record<string, unknown>;
/** The part of Prisma's `where` these queries use, applied to one row. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'AND') return (want as Row[]).every((w) => matches(row, w));
    if (key === 'OR') return (want as Row[]).some((w) => matches(row, w));
    const value = row[key];
    if (want === null || typeof want !== 'object') return value === want;
    return Object.entries(want).every(([operator, operand]) => {
      switch (operator) {
        case 'in':
          return (operand as unknown[]).includes(value);
        case 'not':
          return value !== operand;
        case 'gt':
          return value !== null && (value as Date) > (operand as Date);
        case 'lte':
          return value !== null && (value as Date) <= (operand as Date);
        case 'some':
          return (value as unknown[]).length > 0;
        case 'is':
          return operand === null
            ? value === null
            : value !== null && matches(value as Row, operand as Row);
        case 'isNot':
          return value !== operand;
        default:
          throw new Error(`Unsupported operator ${operator}`);
      }
    });
  });
}
/** Backs the mocked delegate with one post, so every condition counts. */
function storedPost(test: ReturnType<typeof setup>, overrides: Row = {}) {
  const row: Row = {
    ...post,
    status: 'SCHEDULED',
    scheduledAt: new Date(Date.now() - 1000),
    deliveryClaimOwner: null,
    deliveryClaimExpiresAt: null,
    deliveryNextAttemptAt: null,
    mutualPromotionDelivery: null,
    adSalePlacements: [],
    ...overrides,
  };
  test.prisma.telegramManagedPost.updateMany.mockImplementation(
    async ({ where, data }: { where: Row; data: Row }) => {
      if (!matches(row, where)) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
  );
  test.prisma.telegramManagedPost.count.mockImplementation(
    async ({ where }: { where: Row }) => (matches(row, where) ? 1 : 0),
  );
  return row;
}
/** Like the real publisher: passes the send fence, records FAILED on refusal. */
function refuseFirstSender(
  test: ReturnType<typeof setup>,
  row: Row,
  message: string,
  afterRefusal: Row = {},
) {
  const sent: string[][] = [];
  test.publication.publishManagedPost.mockReset();
  test.publication.publishManagedPost.mockImplementation(async () => {
    await assertManagedPostDeliveryActive(test.prisma as never, post.id);
    sent.push([
      ...(managedPostDeliveryContext.getStore()?.refusedSenders ?? []),
    ]);
    if (sent.length > 1) {
      row.status = 'PUBLISHED';
      return { status: 'PUBLISHED' };
    }
    Object.assign(row, { status: 'FAILED' }, afterRefusal);
    throw new Error(message);
  });
  return sent;
}

describe('durable publication dispatch', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('sends a neighboring post when another post has an unresolved link', async () => {
    const test = setup();
    test.publication.publishManagedPost.mockRejectedValueOnce(
      new UnresolvedManagedPostLinksError('Unresolved target', 1),
    );
    await expect(test.service.dispatch(post)).resolves.toBe(true);
    await expect(
      test.service.dispatch({
        ...post,
        id: 'second',
        telegramChannelId: 'another',
      }),
    ).resolves.toBe(true);
    await flush();
    expect(test.publication.publishManagedPost).toHaveBeenCalledWith(
      'workspace',
      'another',
      'second',
    );
  });

  it('returns after durable claim and sends another channel while a publisher never settles', async () => {
    const test = setup();
    test.publication.publishManagedPost.mockImplementationOnce(
      () => new Promise(() => {}),
    );
    await expect(test.service.dispatch(post)).resolves.toBe(true);
    await expect(
      test.service.dispatch({
        ...post,
        id: 'second',
        telegramChannelId: 'another',
      }),
    ).resolves.toBe(true);
    await flush();
    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(32_000);
    expect(test.prisma.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          deliveryNextAttemptAt: expect.any(Date),
        }),
      }),
    );
  });

  it('can recover an expired claim even if the previous failure-persistence promise hangs', async () => {
    const test = setup();
    test.publication.publishManagedPost.mockImplementationOnce(
      () => new Promise(() => {}),
    );
    await test.service.dispatch(post);
    await flush();
    // Failure recovery itself can wait on a broken database connection. The
    // durable lease, not an immortal in-process set, decides who can recover.
    test.journal.summarise.mockImplementationOnce(() => new Promise(() => {}));
    await jest.advanceTimersByTimeAsync(32_000);
    await expect(test.service.dispatch(post)).resolves.toBe(true);
    await flush();
    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(2);
  });

  it('picks up a publishing post after persisting FAILED throws', async () => {
    const test = setup();
    let expiresAt: Date | null = null;
    test.publication.publishManagedPost.mockRejectedValueOnce(
      new Error('send failed'),
    );
    test.prisma.telegramManagedPost.updateMany.mockImplementation(
      (input: {
        data: { status?: string; deliveryClaimExpiresAt?: Date | null };
      }) => {
        if (input.data.status === 'FAILED')
          return Promise.reject(new Error('database unavailable'));
        if ('deliveryClaimExpiresAt' in input.data)
          expiresAt = input.data.deliveryClaimExpiresAt ?? null;
        return Promise.resolve({ count: 1 });
      },
    );
    const findMany = jest.fn(() =>
      Promise.resolve(expiresAt && expiresAt <= new Date() ? [post] : []),
    );
    const reconciliation = new TelegramManagedPostReconciliationService(
      { telegramManagedPost: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      { isProductionDeliveryRuntime: () => true } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      test.service,
    );

    await test.service.dispatch(post);
    await flush();
    await expect(
      reconciliation.publishDueLocallyScheduledManagedPosts(),
    ).resolves.toEqual({ considered: 1, published: 1, failed: 0 });
    await flush();
    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(2);
  });

  it('holds the claim past the send deadline when the claim write is slow', async () => {
    const test = setup();
    const claimedAt = Date.now();
    let expiresAt = 0;
    let failedAt = 0;
    test.publication.publishManagedPost.mockImplementationOnce(
      () => new Promise(() => {}),
    );
    test.prisma.telegramManagedPost.updateMany.mockImplementation(
      (input: {
        data: { status?: string; deliveryClaimExpiresAt?: Date | null };
      }) => {
        if (input.data.status === 'FAILED') failedAt = Date.now();
        if (input.data.status !== 'PUBLISHING')
          return Promise.resolve({ count: 1 });
        expiresAt = input.data.deliveryClaimExpiresAt!.getTime();
        // The send deadline starts only once this write has returned.
        return new Promise((resolve) =>
          setTimeout(() => resolve({ count: 1 }), 4_000),
        );
      },
    );
    const admitted = test.service.dispatch(post);
    await jest.advanceTimersByTimeAsync(4_000);
    await expect(admitted).resolves.toBe(true);
    await jest.advanceTimersByTimeAsync(32_000);
    expect(expiresAt - claimedAt).toBeGreaterThanOrEqual(30_000 + 10_000);
    expect(failedAt).toBeGreaterThan(0);
    expect(expiresAt).toBeGreaterThan(failedAt);
  });

  it('bounds admission when a journal read never resolves without blocking another channel', async () => {
    const test = setup();
    test.journal.summarise.mockImplementationOnce(() => new Promise(() => {}));
    const stalled = test.service.dispatch(post);
    await expect(
      test.service.dispatch({ ...post, id: 'healthy' }),
    ).resolves.toBe(true);
    await jest.advanceTimersByTimeAsync(5_000);
    await expect(stalled).resolves.toBe(false);
    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(1);
  });

  it('never launches a send after an admission claim returns late', async () => {
    const test = setup();
    let release!: (value: { count: number }) => void;
    test.prisma.telegramManagedPost.updateMany.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const pending = test.service.dispatch(post);
    await flush();
    await jest.advanceTimersByTimeAsync(5_000);
    expect(await pending).toBe(false);
    release({ count: 1 });
    await flush();
    expect(test.publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('never sends when the durable claim is rejected by another worker', async () => {
    const test = setup();
    test.prisma.telegramManagedPost.updateMany.mockResolvedValue({ count: 0 });
    expect(await test.service.dispatch(post)).toBe(false);
    expect(test.publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('reconciles uncertain remote outcome without resending', async () => {
    const test = setup('UNKNOWN');
    await test.service.dispatch(post);
    await flush();
    expect(
      test.reconciliation.reconcileManagedPostIdentities,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ explicit: true, postId: post.id }),
    );
    expect(test.publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('stretches uncertain checks to hours and stops after 24 hours', async () => {
    const test = setup('UNKNOWN');
    const gaps: number[] = [];
    let last: { lastError?: string } = {};
    // Virtual clock: each check runs exactly when the previous one scheduled it.
    for (let check = 0; check < 100; check++) {
      test.prisma.telegramManagedPost.updateMany.mockClear();
      await test.service.dispatch(post);
      await flush();
      const failed = test.prisma.telegramManagedPost.updateMany.mock.calls
        .map(([input]) => input.data)
        .find((data) => data.status === 'FAILED');
      last = failed;
      if (!failed.deliveryNextAttemptAt) break;
      const next = failed.deliveryNextAttemptAt as Date;
      gaps.push((next.getTime() - Date.now()) / 60_000);
      jest.setSystemTime(next);
    }
    expect(gaps).toEqual([
      ...Array(6).fill(5),
      ...Array(4).fill(60),
      ...Array(4).fill(240),
      210,
    ]);
    expect(last.lastError).toContain('after 24 hours');
    expect(test.publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('accepts recovered publication and does not overwrite it as failed', async () => {
    const test = setup('UNKNOWN');
    test.prisma.telegramManagedPost.findFirst.mockResolvedValue({
      status: 'PUBLISHED',
    });
    await test.service.dispatch(post);
    await flush();
    expect(
      test.prisma.telegramManagedPost.updateMany.mock.calls.some(
        ([input]) => input.data.status === 'FAILED',
      ),
    ).toBe(false);
  });

  it('schedules confirmed rate-limit rejection at Telegram retry deadline', async () => {
    const test = setup('RETRY');
    const retryAt = new Date(Date.now() + 70_000);
    test.journal.summarise.mockResolvedValue({ state: 'RETRY', retryAt });
    test.publication.publishManagedPost.mockRejectedValue(
      new Error('rate limited'),
    );
    await test.service.dispatch(post);
    await flush();
    expect(test.prisma.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deliveryNextAttemptAt: retryAt }),
      }),
    );
  });

  describe('reserve bot after a confirmed 429 (plan 5.5)', () => {
    function limited() {
      const test = setup('RETRY');
      const retryAt = new Date(Date.now() + 60_000);
      test.journal.summarise.mockResolvedValue({ state: 'RETRY', retryAt });
      test.journal.rateLimitedSenders.mockResolvedValue({
        senders: ['BOT:primary'],
        pauseMs: 60_000,
      });
      test.publication.publishManagedPost
        .mockRejectedValueOnce(new Error('Too Many Requests'))
        .mockResolvedValue({ status: 'PUBLISHED' });
      return { test, retryAt };
    }

    it('retries an ad post once through the reserve inside the same claim', async () => {
      const { test } = limited();
      const row = storedPost(test, { adSalePlacements: [{}] });
      const sent = refuseFirstSender(test, row, 'Too Many Requests');
      await test.service.dispatch(post);
      await flush();
      // Both senders passed the fence; the first left FAILED behind.
      expect(sent).toEqual([[], ['BOT:primary']]);
      expect(row).toMatchObject({
        status: 'PUBLISHED',
        deliveryClaimOwner: null,
      });
      expect(test.alerts.notify).not.toHaveBeenCalled();
    });

    it('switches for a pause of exactly the tolerance, whatever is left of it by now', async () => {
      const { test } = limited();
      test.journal.rateLimitedSenders.mockResolvedValue({
        senders: ['BOT:primary'],
        pauseMs: 10_000,
      });
      test.journal.summarise.mockResolvedValue({
        state: 'RETRY',
        retryAt: new Date(Date.now() + 4_000),
      });
      await test.service.dispatch(post);
      await flush();
      expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(2);
    });

    it('excludes the limited bot and authorises handing over only its operation', async () => {
      const { test } = limited();
      const seen: unknown[] = [];
      test.publication.publishManagedPost.mockReset();
      test.publication.publishManagedPost
        .mockImplementationOnce(async () => {
          seen.push(managedPostDeliveryContext.getStore()?.rateLimited?.size);
          throw new Error('Too Many Requests');
        })
        .mockImplementationOnce(async () => {
          const context = managedPostDeliveryContext.getStore();
          seen.push(
            [...(context?.rateLimited ?? [])],
            [...(context?.refusedSenders ?? [])],
          );
          return { status: 'PUBLISHED' };
        });
      await test.service.dispatch(post);
      await flush();
      expect(seen).toEqual([0, ['BOT:primary'], ['BOT:primary']]);
    });

    it.each([
      [
        'an ordinary post',
        (t: ReturnType<typeof limited>['test']) =>
          t.prisma.telegramManagedPost.count.mockResolvedValue(0),
      ],
      [
        'a limit not known to be token-wide',
        (t: ReturnType<typeof limited>['test']) =>
          t.journal.tokenRateLimitedElsewhere.mockResolvedValue(false),
      ],
      [
        'a channel slot that is taken',
        (t: ReturnType<typeof limited>['test']) =>
          t.journal.channelSlotFree.mockResolvedValue(false),
      ],
      [
        'a pause shorter than the tolerance',
        (t: ReturnType<typeof limited>['test']) =>
          t.journal.rateLimitedSenders.mockResolvedValue({
            senders: ['BOT:primary'],
            pauseMs: 9_999,
          }),
      ],
    ])('waits for retry_after for %s', async (_name, arrange) => {
      const { test } = limited();
      arrange(test);
      await test.service.dispatch(post);
      await flush();
      expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(1);
      expect(test.prisma.telegramManagedPost.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'FAILED' }),
        }),
      );
    });

    it.each([
      ['the paused bot still holds it', 'BOT:primary', 30_000],
      ['the reserve got its own 429', 'BOT:reserve', 60_000],
    ])(
      'after a chosen reserve sent nothing, comes back when %s',
      async (_name, holder, delayMs) => {
        const now = Date.now();
        jest.spyOn(Date, 'now').mockReturnValue(now);
        const { test } = limited();
        test.publication.publishManagedPost.mockReset();
        test.publication.publishManagedPost.mockRejectedValue(
          new Error('Publication claim is no longer active'),
        );
        test.journal.rateLimitedSenders
          .mockResolvedValueOnce({ senders: ['BOT:primary'], pauseMs: 60_000 })
          .mockResolvedValue({ senders: [holder], pauseMs: 60_000 });
        await test.service.dispatch(post);
        await flush();
        jest.restoreAllMocks();
        expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(2);
        expect(test.prisma.telegramManagedPost.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              status: 'FAILED',
              deliveryNextAttemptAt: new Date(now + delayMs),
            }),
          }),
        );
      },
    );

    it('switches at most once per claim', async () => {
      const { test } = limited();
      test.publication.publishManagedPost.mockReset();
      test.publication.publishManagedPost.mockRejectedValue(
        new Error('Too Many Requests'),
      );
      await test.service.dispatch(post);
      await flush();
      expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(2);
    });
  });

  it('blocks permanent rejection without an endless retry timer', async () => {
    const test = setup('BLOCKED');
    await expect(test.service.dispatch(post)).rejects.toThrow(
      'permanently rejected',
    );
    expect(test.publication.publishManagedPost).not.toHaveBeenCalled();
    expect(test.prisma.telegramManagedPost.updateMany).not.toHaveBeenCalled();
  });

  it('tries the next sender in the same claim after a sender refusal', async () => {
    const test = setup();
    test.journal.summarise
      .mockResolvedValueOnce({ state: 'READY', retryAt: null }) // admission
      .mockResolvedValueOnce({ state: 'READY', retryAt: null }) // before send
      .mockResolvedValue({
        state: 'BLOCKED',
        retryAt: null,
        senderRefused: true,
      });
    const contexts: Array<Set<string> | undefined> = [];
    test.publication.publishManagedPost.mockImplementation(async () => {
      const context = managedPostDeliveryContext.getStore();
      contexts.push(context?.refusedSenders);
      if (contexts.length === 1) throw new Error('bot revoked');
      return { status: 'PUBLISHED' };
    });

    await test.service.dispatch(post);
    await flush();

    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(2);
    expect(contexts[1]).toBe(contexts[0]);
    expect([...contexts[1]!]).toEqual(['BOT:primary']);
    expect(test.prisma.telegramManagedPost.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });

  function refused() {
    const test = setup();
    test.journal.summarise
      .mockResolvedValueOnce({ state: 'READY', retryAt: null }) // admission
      .mockResolvedValueOnce({ state: 'READY', retryAt: null }) // before send
      .mockResolvedValue({
        state: 'BLOCKED',
        retryAt: null,
        senderRefused: true,
      });
    return test;
  }

  it('lets the next sender send after the publisher recorded FAILED for the refused one', async () => {
    const test = refused();
    const row = storedPost(test);
    const sent = refuseFirstSender(test, row, 'need administrator rights');

    await test.service.dispatch(post);
    await flush();

    expect(sent).toEqual([[], ['BOT:primary']]);
    expect(row).toMatchObject({
      status: 'PUBLISHED',
      deliveryClaimOwner: null,
    });
    expect(test.alerts.notify).not.toHaveBeenCalled();
  });

  it.each([
    ['another worker owns the claim', { deliveryClaimOwner: 'other-worker' }],
    ['the claim has expired', { deliveryClaimExpiresAt: new Date(0) }],
    ['the post was withdrawn', { status: 'DRAFT' }],
  ])('does not try the next sender when %s', async (_name, change) => {
    const test = refused();
    const row = storedPost(test);
    refuseFirstSender(test, row, 'refused', change);

    await test.service.dispatch(post);
    await flush();

    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(1);
  });

  it('stops after the last sender refuses and retries later instead of blocking forever', async () => {
    const test = setup();
    test.journal.summarise
      .mockResolvedValueOnce({ state: 'READY', retryAt: null }) // admission
      .mockResolvedValueOnce({ state: 'READY', retryAt: null }) // before send
      .mockResolvedValue({
        state: 'BLOCKED',
        retryAt: null,
        senderRefused: true,
      });
    test.publication.publishManagedPost.mockRejectedValue(new Error('refused'));

    await test.service.dispatch(post);
    await flush();

    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(4);
    expect(test.prisma.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          deliveryNextAttemptAt: expect.any(Date),
        }),
      }),
    );
  });

  it('tells the owner when every sender refused instead of calling it a content rejection', async () => {
    const test = setup();
    test.journal.summarise
      .mockResolvedValueOnce({ state: 'READY', retryAt: null })
      .mockResolvedValueOnce({ state: 'READY', retryAt: null })
      .mockResolvedValue({
        state: 'BLOCKED',
        retryAt: null,
        senderRefused: true,
      });
    test.publication.publishManagedPost.mockRejectedValue(new Error('refused'));

    await test.service.dispatch(post);
    await flush();

    expect(test.alerts.notify).toHaveBeenCalledTimes(1);
    expect(test.alerts.notify).toHaveBeenCalledWith(post, 'SENDERS_EXHAUSTED');
  });

  it('does not call the senders exhausted when the deadline cut the switching short', async () => {
    const test = setup();
    test.journal.summarise
      .mockResolvedValueOnce({ state: 'READY', retryAt: null })
      .mockResolvedValueOnce({ state: 'READY', retryAt: null })
      .mockResolvedValue({
        state: 'BLOCKED',
        retryAt: null,
        senderRefused: true,
      });
    test.publication.publishManagedPost.mockReturnValue(new Promise(() => {}));

    await test.service.dispatch(post);
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    await flush();

    expect(test.alerts.notify).toHaveBeenCalledWith(post, 'RETRY');
    expect(test.alerts.notify).not.toHaveBeenCalledWith(
      post,
      'SENDERS_EXHAUSTED',
    );
  });

  it('retries soon when the deadline fires just before the attempt records that it sent nothing', async () => {
    const test = setup();
    let recorded = false;
    test.journal.summarise.mockImplementation(() =>
      Promise.resolve(
        recorded
          ? { state: 'RETRY', retryAt: new Date(Date.now() + 30_000) }
          : test.publication.publishManagedPost.mock.calls.length
            ? { state: 'UNKNOWN', retryAt: null, since: new Date() }
            : { state: 'READY', retryAt: null },
      ),
    );
    test.publication.publishManagedPost.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30_500));
      recorded = true;
      throw new Error('Publication claim is no longer active');
    });

    await test.service.dispatch(post);
    await jest.advanceTimersByTimeAsync(31_000);
    await flush();

    expect(test.alerts.notify).toHaveBeenCalledWith(post, 'RETRY');
    const failed = test.prisma.telegramManagedPost.updateMany.mock.calls
      .map(([input]) => (input as { data: Record<string, unknown> }).data)
      .find((data) => data.status === 'FAILED');
    expect(
      (failed!.deliveryNextAttemptAt as Date).getTime() - Date.now(),
    ).toBeLessThanOrEqual(30_000);
  });

  it('continues with the next sender when an earlier claim ended on a sender refusal', async () => {
    const test = setup();
    test.journal.summarise.mockResolvedValue({
      state: 'BLOCKED',
      retryAt: null,
      senderRefused: true,
    });

    await expect(test.service.dispatch(post)).resolves.toBe(true);
    await flush();

    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(1);
  });

  it('starts every new claim without the senders refused by an earlier claim', async () => {
    const test = setup();
    test.journal.summarise.mockResolvedValue({ state: 'READY', retryAt: null });
    const contexts: Array<Set<string> | undefined> = [];
    test.publication.publishManagedPost.mockImplementation(async () => {
      contexts.push(managedPostDeliveryContext.getStore()?.refusedSenders);
      return { status: 'PUBLISHED' };
    });

    await test.service.dispatch(post);
    await test.service.dispatch(post);
    await flush();

    expect(contexts.map((set) => set?.size)).toEqual([0, 0]);
  });

  it('gives the post to the bot in the same claim when the Premium account is disconnected', async () => {
    const test = setup();
    const row = storedPost(test);
    const attempts: unknown[] = [];
    test.publication.publishManagedPost.mockImplementation(async () => {
      const delivery = managedPostDeliveryContext.getStore()!;
      attempts.push([delivery.premiumFirst, [...delivery.refusedSenders!]]);
      if (delivery.premiumFirst) {
        delivery.premiumSender = 'MTPROTO:premium';
        row.status = 'FAILED';
        throw new Error('Telegram user account is not connected');
      }
      row.status = 'PUBLISHED';
      return { status: 'PUBLISHED' };
    });
    await test.service.dispatch(post);
    await flush();
    expect(attempts).toEqual([
      [true, []],
      [false, ['MTPROTO:premium']],
    ]);
    expect(row.status).toBe('PUBLISHED');
    expect(test.alerts.notify).not.toHaveBeenCalled();
  });

  it.each([
    ['with an earlier refusal', { state: 'BLOCKED', senderRefused: true }],
    ['a bot already started', { state: 'READY', acceptedVia: 'BOT' }],
  ])('does not offer a post %s to the Premium account', async (_name, seen) => {
    const test = setup();
    test.journal.summarise.mockResolvedValue({ ...seen, retryAt: null });
    let premiumFirst: boolean | undefined;
    test.publication.publishManagedPost.mockImplementation(async () => {
      premiumFirst = managedPostDeliveryContext.getStore()!.premiumFirst;
    });
    await test.service.dispatch(post);
    await flush();
    expect(premiumFirst).toBe(false);
  });

  it('does not try another sender after a content rejection', async () => {
    const test = setup();
    test.journal.summarise
      .mockResolvedValueOnce({ state: 'READY', retryAt: null }) // admission
      .mockResolvedValueOnce({ state: 'READY', retryAt: null }) // before send
      .mockResolvedValue({ state: 'BLOCKED', retryAt: null });
    test.publication.publishManagedPost.mockRejectedValue(
      new Error('too long'),
    );

    await test.service.dispatch(post);
    await flush();

    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(1);
  });

  it('fences preparation resuming after deadline before any remote call', async () => {
    const prisma = {
      telegramManagedPost: { count: jest.fn().mockResolvedValue(0) },
    };
    const controller = new AbortController();
    controller.abort();
    await expect(
      managedPostDeliveryContext.run(
        { postId: post.id, owner: 'expired', signal: controller.signal },
        () => assertManagedPostDeliveryActive(prisma as never, post.id),
      ),
    ).rejects.toBeDefined();
    expect(prisma.telegramManagedPost.count).not.toHaveBeenCalled();
  });

  it('can admit 100 independent channel deadlines without waiting for the first send', async () => {
    const test = setup();
    test.publication.publishManagedPost.mockImplementation(
      () => new Promise(() => {}),
    );
    for (let i = 0; i < 100; i++)
      expect(
        await test.service.dispatch({
          ...post,
          id: `post-${i}`,
          telegramChannelId: `channel-${i}`,
        }),
      ).toBe(true);
    await flush();
    expect(test.publication.publishManagedPost).toHaveBeenCalledTimes(100);
    await jest.advanceTimersByTimeAsync(30_000);
  });
});
