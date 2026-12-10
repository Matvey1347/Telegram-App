import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  MANAGED_POST_MOVE_UNCERTAIN,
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
      if (op === 'equals') return value !== null && +value === +(arg as Date);
      if (op === 'gt') return value !== null && value > (arg as never);
      if (op === 'lte') return value !== null && value <= (arg as never);
      if (op === 'startsWith')
        return String(value ?? '').startsWith(arg as string);
      throw new Error(`Unsupported filter ${op}`);
    });
  });
}

const minute = 60_000;
const at = (offset: number) => new Date(Date.now() + offset);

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
  const prisma = {
    telegramManagedPost: {
      findFirst: jest.fn(() => Promise.resolve({ ...post })),
      updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) => {
        if (!matches(post, where)) return Promise.resolve({ count: 0 });
        Object.assign(post, data);
        return Promise.resolve({ count: 1 });
      }),
    },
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
  return { service, post, queue, prisma, mtproto, move, from, to };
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
      new Error('CHAT_ADMIN_REQUIRED'),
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
    ['is due within a minute', { scheduledAt: at(30_000) }],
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

  it('refuses a target within a minute', async () => {
    const { move, mtproto } = setup();

    await expect(move(at(30_000))).rejects.toThrow(BadRequestException);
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
});
