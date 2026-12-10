import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  MTPROTO_LATE_APPLY_MS,
  TelegramScheduledMoveRefused,
} from '@api/telegram/shared/mtproto/telegram-mtproto-scheduled-move';
import {
  MANAGED_POST_MOVE_UNCERTAIN,
  MANAGED_POST_MOVE_UNRESOLVED,
  TelegramManagedPostTimeMoveService,
} from './telegram-managed-post-time-move.service';

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

/** Evaluates the Prisma filters the service uses against one in-memory row. */
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR')
      return (condition as Where[]).some((item) => matches(row, item));
    if (key === 'sendOperations') return !row.uncertainSend;
    if (key === 'nativeRecovery') {
      const status = row.nativeRecoveryStatus as string | null;
      const is = (condition as { is: { status: { notIn: string[] } } | null })
        .is;
      return is === null
        ? status === null
        : status !== null && !is.status.notIn.includes(status);
    }
    const value = row[key] as never;
    if (condition === null) return value === null;
    if (condition instanceof Date) return +value === +condition;
    if (typeof condition !== 'object') return value === condition;
    return Object.entries(condition).every(([op, arg]) => {
      if (op === 'equals')
        return arg instanceof Date
          ? value !== null && +value === +arg
          : value === arg;
      if (op === 'gt') return value !== null && value > (arg as never);
      if (op === 'lte') return value !== null && value <= (arg as never);
      if (op === 'startsWith')
        return String(value ?? '').startsWith(arg as string);
      throw new Error(`Unsupported filter ${op}`);
    });
  });
}

const minute = 60_000;
// Whole seconds, as Telegram schedules them.
const at = (offset: number) =>
  new Date(Math.floor((Date.now() + offset) / 1000) * 1000);

function setup(overrides: Row = {}) {
  const from = at(60 * minute);
  const to = at(120 * minute);
  const post: Row = {
    id: 'post-1',
    workspaceId: 'workspace-1',
    telegramChannelId: 'channel-1',
    status: 'SCHEDULED',
    scheduleMode: 'TELEGRAM_NATIVE',
    scheduledAt: from,
    sourceType: 'MTPROTO',
    sourceId: 'account-1',
    telegramScheduledMessageIds: ['11', '12'],
    telegramRemoteStatus: 'SCHEDULED',
    lastError: null,
    deliveryClaimOwner: null,
    deliveryClaimExpiresAt: null,
    uncertainSend: false,
    nativeRecoveryStatus: null,
    telegramChannel: {
      username: 'test',
      telegramChatId: '-100',
      inviteLink: null,
      telegramAccessHash: null,
    },
    ...overrides,
  };
  // Telegram's scheduled queue: message ID -> scheduled instant.
  const queue = new Map(
    (post.telegramScheduledMessageIds as string[]).map((id) => [
      id,
      (post.scheduledAt as Date).toISOString(),
    ]),
  );
  // A kept native-replacement acknowledgement, when the post has one.
  const recovery: Row = { scheduledAt: post.scheduledAt };
  const tx = {
    telegramManagedPost: {
      findFirst: jest.fn(() => Promise.resolve({ ...post })),
      updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) => {
        if (!matches(post, where)) return Promise.resolve({ count: 0 });
        Object.assign(post, data);
        return Promise.resolve({ count: 1 });
      }),
    },
    telegramManagedPostNativeRecovery: {
      updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) => {
        if (post.nativeRecoveryStatus !== where.status)
          return Promise.resolve({ count: 0 });
        Object.assign(recovery, data);
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const mtproto = {
    moveScheduledMessages: jest.fn(
      ({
        messageIds,
        scheduleAt,
      }: {
        messageIds: string[];
        scheduleAt: Date;
      }) => {
        messageIds.forEach((id) => queue.set(id, scheduleAt.toISOString()));
        return Promise.resolve();
      },
    ),
    getScheduledHistory: jest.fn(() =>
      Promise.resolve([...queue].map(([id, date]) => ({ id, date }))),
    ),
  };
  const access = {
    connectedAccount: jest.fn(() => Promise.resolve({ id: 'account-1' })),
    accountCredentials: () => ({ apiId: '1', apiHash: 'h', session: 's' }),
    mtprotoChannelReference: () => ({ username: 'test' }),
  };
  const service = new TelegramManagedPostTimeMoveService(
    prisma as never,
    access as never,
    mtproto as never,
  );
  const move = (target = to) =>
    service.move({
      workspaceId: 'workspace-1',
      postId: 'post-1',
      from,
      to: target,
    });
  return { service, post, queue, prisma, mtproto, move, from, to, recovery };
}

describe('TelegramManagedPostTimeMoveService', () => {
  it('moves a native schedule in place and stores the time Telegram has', async () => {
    const { post, queue, mtproto, move, to } = setup();

    await expect(move()).resolves.toEqual(to);

    expect(mtproto.moveScheduledMessages).toHaveBeenCalledWith(
      expect.objectContaining({ messageIds: ['11', '12'], scheduleAt: to }),
    );
    expect([...queue.values()]).toEqual([to.toISOString(), to.toISOString()]);
    expect(post).toMatchObject({
      scheduledAt: to,
      telegramScheduledMessageIds: ['11', '12'],
      telegramRemoteStatus: 'SCHEDULED',
      deliveryClaimOwner: null,
      lastError: null,
    });
  });

  it('accepts a move whose response was lost but which Telegram applied', async () => {
    const { post, mtproto, move, to, queue } = setup();
    mtproto.moveScheduledMessages.mockImplementationOnce(
      ({ messageIds, scheduleAt }) => {
        messageIds.forEach((id) => queue.set(id, scheduleAt.toISOString()));
        return Promise.reject(new Error('socket closed'));
      },
    );

    await expect(move()).resolves.toEqual(to);
    expect(post.telegramRemoteStatus).toBe('SCHEDULED');
  });

  it('keeps the original time and reports a definite Telegram rejection', async () => {
    const { post, mtproto, move, from } = setup();
    mtproto.moveScheduledMessages.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('CHAT_ADMIN_REQUIRED'),
    );

    await expect(move()).rejects.toThrow('CHAT_ADMIN_REQUIRED');
    expect(post).toMatchObject({
      scheduledAt: from,
      telegramRemoteStatus: 'SCHEDULED',
      deliveryClaimOwner: null,
    });
  });

  it.each([
    [
      'part of an album moved',
      (queue: Map<string, string>, to: Date) =>
        queue.set('11', to.toISOString()),
    ],
    ['the queue could not be read', () => undefined],
  ])(
    'keeps the fence when %s, then verify() resolves it after a stop',
    async (_, partial) => {
      const { service, post, queue, prisma, mtproto, move, to } = setup();
      mtproto.moveScheduledMessages.mockImplementationOnce(() => {
        partial(queue, to);
        return Promise.reject(new Error('timeout'));
      });
      if (partial.length < 2)
        mtproto.getScheduledHistory.mockRejectedValueOnce(new Error('timeout'));

      await expect(move()).rejects.toThrow(MANAGED_POST_MOVE_UNCERTAIN);
      expect(post).toMatchObject({
        telegramRemoteStatus: 'UNKNOWN',
        lastError: MANAGED_POST_MOVE_UNCERTAIN,
      });
      // The fence holds: no second move while the outcome is unproven.
      await expect(move(at(180 * minute))).rejects.toThrow(ConflictException);
      // A live claim is never taken over.
      await expect(service.verify('workspace-1', 'post-1')).rejects.toThrow(
        ConflictException,
      );

      // After the claim expires (process stopped), a read proves the time.
      queue.set('11', to.toISOString()).set('12', to.toISOString());
      post.deliveryClaimExpiresAt = at(-minute);
      await expect(service.verify('workspace-1', 'post-1')).resolves.toEqual(
        to,
      );
      expect(post).toMatchObject({
        scheduledAt: to,
        telegramRemoteStatus: 'SCHEDULED',
        deliveryClaimOwner: null,
      });
      expect(prisma.telegramManagedPost.updateMany).toHaveBeenCalled();
      expect(mtproto.moveScheduledMessages).toHaveBeenCalledTimes(1);
    },
  );

  it('never projects over an owner that replaced the claim meanwhile', async () => {
    const { post, mtproto, move, from } = setup();
    mtproto.moveScheduledMessages.mockImplementationOnce(() => {
      post.deliveryClaimOwner = 'reschedule:other';
      return Promise.resolve();
    });

    await expect(move()).rejects.toThrow(MANAGED_POST_MOVE_UNCERTAIN);
    expect(post).toMatchObject({
      scheduledAt: from,
      deliveryClaimOwner: 'reschedule:other',
    });
  });

  // Assumption checked at acceptance on a test channel: editing schedule_date
  // keeps message IDs. If Telegram re-created the messages instead, nothing is
  // projected from unproven IDs and the fence stays.
  it('does not trust a move after which the stored message IDs are gone', async () => {
    const { post, queue, mtproto, move, from, to } = setup();
    mtproto.moveScheduledMessages.mockImplementationOnce(() => {
      queue.clear();
      queue.set('21', to.toISOString()).set('22', to.toISOString());
      return Promise.resolve();
    });

    await expect(move()).rejects.toThrow(MANAGED_POST_MOVE_UNCERTAIN);
    expect(post).toMatchObject({
      scheduledAt: from,
      telegramScheduledMessageIds: ['11', '12'],
      telegramRemoteStatus: 'UNKNOWN',
    });
  });

  it('survives a stop between the Telegram move and the stored projection', async () => {
    const { service, post, prisma, move, from, to } = setup();
    const write =
      prisma.telegramManagedPost.updateMany.getMockImplementation()!;
    prisma.telegramManagedPost.updateMany
      .mockImplementationOnce(write)
      .mockRejectedValueOnce(new Error('process stopped'));

    await expect(move()).rejects.toThrow('process stopped');
    expect(post).toMatchObject({
      scheduledAt: from,
      telegramRemoteStatus: 'UNKNOWN',
    });

    post.deliveryClaimExpiresAt = at(-minute);
    await expect(service.verify('workspace-1', 'post-1')).resolves.toEqual(to);
    expect(post.scheduledAt).toEqual(to);
  });

  it.each([
    ['is already being sent', { status: 'PUBLISHING' }],
    [
      'is owned by another operation',
      {
        deliveryClaimOwner: 'reschedule:x',
        deliveryClaimExpiresAt: at(minute),
      },
    ],
    ['has an uncertain send', { uncertainSend: true }],
    [
      'has an uncertain native replacement',
      { nativeRecoveryStatus: 'STARTED' },
    ],
    ['is due within eight minutes', { scheduledAt: at(7 * minute) }],
    [
      'has a native replacement in preparation',
      { nativeRecoveryStatus: 'PREPARED' },
    ],
    ['has an unverified Telegram state', { telegramRemoteStatus: 'UNKNOWN' }],
  ])(
    'refuses to move a post that %s and touches nothing',
    async (_, overrides) => {
      const { post, mtproto, service } = setup(overrides);
      const before = { ...post };

      await expect(
        service.move({
          workspaceId: 'workspace-1',
          postId: 'post-1',
          from: post.scheduledAt as Date,
          to: at(120 * minute),
        }),
      ).rejects.toThrow(ConflictException);
      expect(post).toEqual(before);
      expect(mtproto.moveScheduledMessages).not.toHaveBeenCalled();
    },
  );

  it('refuses when the stored time changed since the caller read it', async () => {
    const { service, post, mtproto } = setup();

    await expect(
      service.move({
        workspaceId: 'workspace-1',
        postId: 'post-1',
        from: at(10 * minute),
        to: at(120 * minute),
      }),
    ).rejects.toThrow(ConflictException);
    expect(post.telegramRemoteStatus).toBe('SCHEDULED');
    expect(mtproto.moveScheduledMessages).not.toHaveBeenCalled();
  });

  it('refuses a target within eight minutes', async () => {
    const { move, mtproto } = setup();

    await expect(move(at(7 * minute))).rejects.toThrow(BadRequestException);
    expect(mtproto.moveScheduledMessages).not.toHaveBeenCalled();
  });

  it('moves a local schedule in one conditional write, never a post being sent', async () => {
    const local = {
      scheduleMode: 'LOCAL',
      telegramScheduledMessageIds: [],
      sourceType: 'BOT',
    };
    const scheduled = setup(local);
    await expect(scheduled.move()).resolves.toEqual(scheduled.to);
    expect(scheduled.post.scheduledAt).toEqual(scheduled.to);

    const sending = setup({
      ...local,
      status: 'PUBLISHING',
      deliveryClaimOwner: 'dispatch:1',
    });
    await expect(sending.move()).rejects.toThrow(ConflictException);
    expect(sending.post).toMatchObject({
      status: 'PUBLISHING',
      scheduledAt: sending.from,
    });
    expect(sending.mtproto.moveScheduledMessages).not.toHaveBeenCalled();
  });

  it('keeps the fence after an unknown failure while the old time still shows', async () => {
    const { service, post, mtproto, move, from } = setup();
    // The request may still land after a reconnect.
    mtproto.moveScheduledMessages.mockRejectedValueOnce(new Error('timeout'));

    await expect(move()).rejects.toThrow(MANAGED_POST_MOVE_UNCERTAIN);
    expect(post).toMatchObject({
      scheduledAt: from,
      telegramRemoteStatus: 'UNKNOWN',
    });
    expect(post.deliveryClaimOwner).toMatch(/^move:/);

    // After the claim expires, the queue proves the request never landed.
    post.deliveryClaimExpiresAt = at(-minute);
    await expect(service.verify('workspace-1', 'post-1')).resolves.toEqual(
      from,
    );
    expect(post).toMatchObject({
      telegramRemoteStatus: 'SCHEDULED',
      deliveryClaimOwner: null,
    });
  });

  it('moves to whole seconds, as Telegram schedules them', async () => {
    const { post, mtproto, move, to } = setup();
    const precise = new Date(to.getTime() + 456);

    await expect(move(precise)).resolves.toEqual(to);
    expect(mtproto.moveScheduledMessages).toHaveBeenCalledWith(
      expect.objectContaining({ scheduleAt: to }),
    );
    expect(post.scheduledAt).toEqual(to);
  });

  it('refuses a native schedule without Telegram IDs and changes nothing', async () => {
    const { post, mtproto, move } = setup({ telegramScheduledMessageIds: [] });
    const before = { ...post };

    await expect(move()).rejects.toThrow(ConflictException);
    expect(post).toEqual(before);
    expect(mtproto.moveScheduledMessages).not.toHaveBeenCalled();
  });

  it('never projects onto a post that left the scheduled state meanwhile', async () => {
    const { post, mtproto, move, from } = setup();
    mtproto.moveScheduledMessages.mockImplementationOnce(() => {
      post.status = 'PUBLISHED';
      return Promise.resolve();
    });

    await expect(move()).rejects.toThrow(MANAGED_POST_MOVE_UNCERTAIN);
    expect(post.scheduledAt).toEqual(from);
  });

  it('ends every edit early enough that its latest effect precedes the claim expiry', async () => {
    const { post, mtproto, move } = setup();
    let bound = 0;
    const apply = mtproto.moveScheduledMessages.getMockImplementation()!;
    mtproto.moveScheduledMessages.mockImplementationOnce((request) => {
      const { timeoutMs } = request as unknown as { timeoutMs: number };
      bound = Date.now() + timeoutMs + MTPROTO_LATE_APPLY_MS;
      expect(bound).toBeLessThan(+(post.deliveryClaimExpiresAt as Date));
      return apply(request);
    });

    await move();
    expect(bound).toBeGreaterThan(0);
  });

  it('serializes two operators: no one acts until a late edit can no longer land', async () => {
    const { service, post, queue, mtproto, move, from, to } = setup();
    const later = at(180 * minute);
    let cut: ((error: Error) => void) | undefined;
    mtproto.moveScheduledMessages.mockImplementationOnce(
      () => new Promise<void>((_, reject) => (cut = reject)),
    );
    const operatorA = move();
    operatorA.catch(() => undefined);
    for (let turn = 0; !cut && turn < 100; turn++) await Promise.resolve();
    // A's edit was really sent under its claim.
    expect(cut).toBeDefined();

    // While A's edit is in flight, B's move and a verify are both refused.
    await expect(
      service.move({
        workspaceId: 'workspace-1',
        postId: 'post-1',
        from,
        to: later,
      }),
    ).rejects.toThrow(ConflictException);
    await expect(service.verify('workspace-1', 'post-1')).rejects.toThrow(
      ConflictException,
    );

    // A's deadline cuts the edit: its outcome is unknown, the old time shows.
    cut!(new Error('Telegram publication deadline reached'));
    await expect(operatorA).rejects.toThrow(MANAGED_POST_MOVE_UNCERTAIN);
    expect(post).toMatchObject({
      scheduledAt: from,
      telegramRemoteStatus: 'UNKNOWN',
    });

    // A's lost edit lands after A's read: that stale snapshot proved nothing.
    queue.set('11', to.toISOString()).set('12', to.toISOString());
    // Only after A's claim expired is the queue read again, and that is final.
    post.deliveryClaimExpiresAt = at(-minute);
    await expect(service.verify('workspace-1', 'post-1')).resolves.toEqual(to);

    // B then moves from the real time, and both sides agree.
    await expect(
      service.move({
        workspaceId: 'workspace-1',
        postId: 'post-1',
        from: to,
        to: later,
      }),
    ).resolves.toEqual(later);
    expect(post.scheduledAt).toEqual(later);
    expect([...queue.values()]).toEqual([
      later.toISOString(),
      later.toISOString(),
    ]);
  });

  it('moves a kept native-replacement acknowledgement with the post', async () => {
    const acked = setup({ nativeRecoveryStatus: 'ACKED' });
    await acked.move();
    expect(acked.recovery.scheduledAt).toEqual(acked.to);

    const none = setup();
    await none.move();
    expect(none.recovery.scheduledAt).toEqual(none.from);
  });

  describe('verify()', () => {
    /** A move fence whose claim expired with the target still recorded. */
    function fenced(overrides: Row = {}) {
      const context = setup();
      Object.assign(context.post, {
        telegramRemoteStatus: 'UNKNOWN',
        lastError: MANAGED_POST_MOVE_UNCERTAIN,
        deliveryClaimOwner: `move:lost@${context.to.getTime()}`,
        deliveryClaimExpiresAt: at(-minute),
        ...overrides,
      });
      const verify = () => context.service.verify('workspace-1', 'post-1');
      return { ...context, verify };
    }

    it('moves a split album again as a whole, then stores the target', async () => {
      const { post, queue, mtproto, verify, to } = fenced();
      queue.set('11', to.toISOString());

      await expect(verify()).resolves.toEqual(to);
      expect(mtproto.moveScheduledMessages).toHaveBeenCalledWith(
        expect.objectContaining({ messageIds: ['11', '12'], scheduleAt: to }),
      );
      expect([...queue.values()]).toEqual([to.toISOString(), to.toISOString()]);
      expect(post).toMatchObject({
        scheduledAt: to,
        telegramRemoteStatus: 'SCHEDULED',
        deliveryClaimOwner: null,
      });
    });

    it.each([
      [
        'is split and its target is too close to repair',
        (queue: Map<string, string>) =>
          queue.set('11', at(2 * minute).toISOString()),
        { deliveryClaimOwner: `move:lost@${at(2 * minute).getTime()}` },
      ],
      [
        'is split with one part too close to its time',
        (queue: Map<string, string>) =>
          queue.set('11', at(2 * minute).toISOString()),
        {},
      ],
      [
        'lost part of its messages from the queue',
        (queue: Map<string, string>) => queue.delete('12'),
        {},
      ],
    ])(
      'releases a post that %s, so it can be deleted',
      async (_, change, overrides) => {
        const { post, queue, mtproto, verify, from } = fenced(overrides);
        change(queue);

        await expect(verify()).rejects.toThrow(MANAGED_POST_MOVE_UNRESOLVED);
        expect(post).toMatchObject({
          scheduledAt: from,
          telegramRemoteStatus: 'UNKNOWN',
          deliveryClaimOwner: null,
          lastError: MANAGED_POST_MOVE_UNRESOLVED,
        });
        expect(mtproto.moveScheduledMessages).not.toHaveBeenCalled();
      },
    );

    it('never finishes toward a target another move replaced meanwhile', async () => {
      const { post, prisma, mtproto, verify } = fenced({
        deliveryClaimOwner: 'move:newer@1',
      });
      prisma.telegramManagedPost.findFirst.mockResolvedValueOnce({
        ...post,
        deliveryClaimOwner: 'move:lost@2',
      });

      await expect(verify()).rejects.toThrow(ConflictException);
      expect(post.deliveryClaimOwner).toBe('move:newer@1');
      expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    });

    it('sends no repair under a claim too old to outlive the edit', async () => {
      const { post, queue, mtproto, verify, to } = fenced();
      queue.set('11', to.toISOString());
      const clock = jest.spyOn(Date, 'now');
      const start = Date.now();
      // The read is slow: the claim no longer covers an edit's late effect.
      mtproto.getScheduledHistory.mockImplementationOnce(() => {
        clock.mockReturnValue(start + 3 * minute);
        return Promise.resolve([...queue].map(([id, date]) => ({ id, date })));
      });

      await expect(verify()).rejects.toThrow(MANAGED_POST_MOVE_UNRESOLVED);
      clock.mockRestore();
      expect(mtproto.moveScheduledMessages).not.toHaveBeenCalled();
      expect(post.deliveryClaimOwner).toBeNull();
    });

    it('keeps the fence and retries later when the queue cannot be read', async () => {
      const { post, mtproto, verify } = fenced();
      mtproto.getScheduledHistory.mockRejectedValueOnce(new Error('timeout'));

      await expect(verify()).rejects.toThrow(MANAGED_POST_MOVE_UNCERTAIN);
      expect(post.deliveryClaimOwner).toMatch(/^move:/);
      expect(post.telegramRemoteStatus).toBe('UNKNOWN');
      expect(+(post.deliveryClaimExpiresAt as Date)).toBeGreaterThan(
        Date.now() + 9 * minute,
      );
    });

    it.each([
      ['a live move claim', { deliveryClaimExpiresAt: at(minute) }],
      ['an expired foreign claim', { deliveryClaimOwner: 'reschedule:x' }],
      [
        'an expired native cancellation',
        { deliveryClaimOwner: 'native-cancel:x' },
      ],
      [
        'no move claim and a foreign error',
        {
          deliveryClaimOwner: null,
          deliveryClaimExpiresAt: null,
          lastError: 'other',
        },
      ],
      ['a post being sent', { status: 'PUBLISHING' }],
      ['an uncertain send', { uncertainSend: true }],
      ['an uncertain native replacement', { nativeRecoveryStatus: 'STARTED' }],
      ['a resolved Telegram state', { telegramRemoteStatus: 'SCHEDULED' }],
    ])('never takes over %s', async (_, overrides) => {
      const { post, mtproto, prisma, verify } = fenced(overrides);
      // A stale read still shows the fence; only the conditional claim decides.
      prisma.telegramManagedPost.findFirst.mockResolvedValueOnce({
        ...post,
        telegramRemoteStatus: 'UNKNOWN',
        deliveryClaimOwner: post.deliveryClaimOwner ?? 'move:stale@0',
      });
      const before = { ...post };

      await expect(verify()).rejects.toThrow(ConflictException);
      expect(post).toEqual(before);
      expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
      expect(mtproto.moveScheduledMessages).not.toHaveBeenCalled();
    });
  });
});
