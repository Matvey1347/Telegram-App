import { errors } from 'telegram';
import { TelegramScheduledMoveRefused } from '@api/telegram/shared/mtproto/telegram-mtproto-scheduled-move';
import {
  MANAGED_POST_MOVE_CUTOFF_MS,
  MANAGED_POST_MOVE_RECHECK_MS,
  MANAGED_POST_MOVE_REFUSED_RECHECK_MS,
  TelegramManagedPostScheduleIntentService,
} from './telegram-managed-post-schedule-intent.service';

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

/** Evaluates the Prisma filters the service uses against one in-memory row. */
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR')
      return (condition as Where[]).some((item) => matches(row, item));
    if (key === 'AND')
      return (condition as Where[]).every((item) => matches(row, item));
    const value = row[key] as never;
    if (condition === null) return value === null;
    if (condition instanceof Date)
      return value !== null && +value === +condition;
    if (typeof condition !== 'object') return value === condition;
    return Object.entries(condition).every(([op, arg]) => {
      if (op === 'gt') return value !== null && value > (arg as never);
      throw new Error(`Unsupported filter ${op}`);
    });
  });
}

const minute = 60_000;
const now = new Date('2026-12-10T12:00:00.000Z');
const at = (offset: number) => new Date(now.getTime() + offset);
const iso = (value: Date) => value.toISOString();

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
    // A pending intent, as a move request stores it.
    scheduleTargetAt: to,
    scheduleCheckAt: now,
    scheduleIntentRevision: 1,
    scheduleIntentError: null,
    // Every time of the chain, as move requests record them.
    scheduleIntentTimes: [at(60 * minute), at(120 * minute)],
    sourceType: 'MTPROTO',
    sourceId: 'account-1',
    telegramScheduledMessageIds: ['11', '12'],
    telegramRemoteStatus: 'SCHEDULED',
    deliveryClaimOwner: null,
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
      iso(post.scheduledAt as Date),
    ]),
  );
  const recovery: Row = { scheduledAt: post.scheduledAt };
  // Null once the row is deleted.
  const stored = { exists: true };
  const tx = {
    telegramManagedPost: {
      findFirst: jest.fn(() =>
        Promise.resolve(stored.exists ? { ...post } : null),
      ),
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
    editScheduledMessagesDate: jest.fn(
      ({
        messageIds,
        scheduleAt,
      }: {
        messageIds: string[];
        scheduleAt: Date;
      }) => {
        // Telegram keeps whole seconds.
        const kept = new Date(Math.floor(scheduleAt.getTime() / 1000) * 1000);
        messageIds.forEach((id) => queue.set(id, iso(kept)));
        return Promise.resolve();
      },
    ),
    getScheduledHistory: jest.fn(() =>
      Promise.resolve([...queue].map(([id, date]) => ({ id, date }))),
    ),
  };
  const access = {
    connectedAccount: jest.fn<Promise<{ id: string }>, []>(() =>
      Promise.resolve({ id: 'account-1' }),
    ),
    accountCredentials: () => ({ apiId: '1', apiHash: 'h', session: 's' }),
    mtprotoChannelReference: () => ({ username: 'test' }),
  };
  const service = new TelegramManagedPostScheduleIntentService(
    prisma as never,
    access as never,
    mtproto as never,
  );
  const converge = () => service.converge('workspace-1', 'post-1');
  return {
    service,
    post,
    queue,
    prisma,
    mtproto,
    recovery,
    stored,
    access,
    converge,
    from,
    to,
  };
}

describe('TelegramManagedPostScheduleIntentService.converge', () => {
  beforeEach(() =>
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] }),
  );
  afterEach(() => jest.useRealTimers());

  const finalCheck = (target: Date) =>
    new Date(
      target.getTime() -
        MANAGED_POST_MOVE_CUTOFF_MS -
        MANAGED_POST_MOVE_RECHECK_MS,
    );

  it('edits in place until Telegram shows the intent, then plans the last looks', async () => {
    const { post, queue, mtproto, converge, from, to } = setup();

    await expect(converge()).resolves.toEqual({
      state: 'MOVED',
      scheduledAt: to,
      targetAt: to,
    });
    // The transport rechecks the cutoff against every observed time.
    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledWith(
      expect.objectContaining({
        messageIds: ['11', '12'],
        scheduleAt: to,
        instants: [from, from],
        cutoffMs: MANAGED_POST_MOVE_CUTOFF_MS,
      }),
    );
    expect([...queue.values()]).toEqual([iso(to), iso(to)]);
    // A last look before the old time, where a late edit would land first.
    expect(post).toMatchObject({
      scheduledAt: to,
      scheduleTargetAt: to,
      scheduleCheckAt: finalCheck(from),
      telegramScheduledMessageIds: ['11', '12'],
    });

    // Then one before the new time, then nothing more.
    jest.setSystemTime(finalCheck(from));
    await converge();
    expect(post.scheduleCheckAt).toEqual(finalCheck(to));
    jest.setSystemTime(finalCheck(to));
    await converge();
    expect(post.scheduleCheckAt).toBeNull();
    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(1);
  });

  it('W1: Telegram unreachable keeps the intent and stops at the cutoff', async () => {
    const { post, mtproto, converge, from, to } = setup();
    mtproto.getScheduledHistory.mockRejectedValue(new Error('timeout'));

    await expect(converge()).resolves.toMatchObject({ state: 'PENDING' });
    expect(post).toMatchObject({
      scheduledAt: from,
      scheduleTargetAt: to,
      scheduleCheckAt: at(MANAGED_POST_MOVE_RECHECK_MS),
    });

    // Near the old time nothing more is planned: it goes out as Telegram holds it.
    jest.setSystemTime(at(60 * minute - MANAGED_POST_MOVE_CUTOFF_MS));
    await converge();
    expect(post).toMatchObject({ scheduledAt: from, scheduleCheckAt: null });
    expect(mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
  });

  it('corrects an edit that landed late with an earlier time (operator A after B)', async () => {
    const { post, queue, mtproto, converge, from, to } = setup();
    await converge();

    // A's older edit to the old time lands after B was shown.
    queue.set('11', iso(from)).set('12', iso(from));
    // The planned look before the old time finds it there and moves it back.
    expect(post.scheduleCheckAt).toEqual(finalCheck(from));
    jest.setSystemTime(finalCheck(from));
    await expect(converge()).resolves.toMatchObject({ state: 'MOVED' });

    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(2);
    expect([...queue.values()]).toEqual([iso(to), iso(to)]);
    expect(post.scheduledAt).toEqual(to);
  });

  it("records Telegram's time when a late edit lands past the cutoff", async () => {
    const { post, queue, mtproto, converge } = setup();
    // An older edit put the post a minute earlier, inside the cutoff.
    const landed = at(59 * minute);
    queue.set('11', iso(landed)).set('12', iso(landed));

    jest.setSystemTime(at(60 * minute - MANAGED_POST_MOVE_CUTOFF_MS));
    await expect(converge()).resolves.toMatchObject({ state: 'PENDING' });
    expect(mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
    // Identity and lifecycle follow the time Telegram really holds.
    expect(post).toMatchObject({ scheduledAt: landed, scheduleCheckAt: null });
  });

  it.each([
    ['one second before the cutoff', -1_000, true],
    ['at the cutoff', 0, false],
    ['one second after the cutoff', 1_000, false],
  ])(
    'edits %s only while both times are beyond it',
    async (_, offset, edits) => {
      const { mtproto, converge } = setup();
      jest.setSystemTime(
        at(60 * minute - MANAGED_POST_MOVE_CUTOFF_MS + offset),
      );

      await converge();
      expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(
        edits ? 1 : 0,
      );
    },
  );

  it('W3: repairs a split album as a whole, and leaves it after the cutoff', async () => {
    const { post, queue, mtproto, converge, from, to } = setup();
    mtproto.editScheduledMessagesDate.mockImplementationOnce(
      ({ scheduleAt }: { scheduleAt: Date }) => {
        queue.set('11', iso(scheduleAt));
        return Promise.reject(new Error('socket closed'));
      },
    );

    await expect(converge()).resolves.toMatchObject({ state: 'PENDING' });
    // Split: no single time is recorded; read again soon.
    expect(post).toMatchObject({
      scheduledAt: from,
      scheduleCheckAt: at(MANAGED_POST_MOVE_RECHECK_MS),
    });

    jest.setSystemTime(at(MANAGED_POST_MOVE_RECHECK_MS));
    await expect(converge()).resolves.toMatchObject({ state: 'MOVED' });
    expect([...queue.values()]).toEqual([iso(to), iso(to)]);

    const late = setup();
    late.queue.set('11', iso(late.to));
    jest.setSystemTime(at(60 * minute - MANAGED_POST_MOVE_CUTOFF_MS));
    await expect(late.converge()).resolves.toMatchObject({ state: 'PENDING' });
    expect(late.mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
    expect(late.post).toMatchObject({
      scheduledAt: late.from,
      scheduleCheckAt: null,
    });
  });

  it('keeps the intent after a refusal', async () => {
    const { post, mtproto, converge, from, to } = setup();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('CHAT_ADMIN_REQUIRED'),
    );

    await expect(converge()).resolves.toMatchObject({ state: 'PENDING' });
    expect(post).toMatchObject({ scheduledAt: from, scheduleTargetAt: to });
  });

  it('W4: stops when the stored message IDs left the queue', async () => {
    const { post, queue, mtproto, converge, from } = setup();
    mtproto.editScheduledMessagesDate.mockImplementationOnce(() => {
      queue.clear();
      queue.set('21', iso(at(120 * minute)));
      return Promise.resolve();
    });

    await expect(converge()).resolves.toMatchObject({ state: 'PENDING' });
    expect(post).toMatchObject({ scheduledAt: from, scheduleCheckAt: null });
  });

  it('never lets an older pass overwrite a newer intent', async () => {
    const { post, prisma, mtproto, converge, from } = setup();
    const newer = at(180 * minute);
    mtproto.getScheduledHistory.mockImplementationOnce(() => {
      // The newer request lands while this pass reads the queue.
      post.scheduleTargetAt = newer;
      post.scheduleCheckAt = now;
      post.scheduleIntentRevision = 2;
      return Promise.resolve([
        { id: '11', date: iso(from) },
        { id: '12', date: iso(from) },
      ]);
    });
    prisma.telegramManagedPost.findFirst.mockResolvedValueOnce({ ...post });

    await converge();
    expect(post).toMatchObject({
      scheduleTargetAt: newer,
      scheduleCheckAt: now,
    });
  });

  it.each([
    ['an operation claimed it', { deliveryClaimOwner: 'native-cancel:x' }],
    ['it was published', { status: 'PUBLISHED' }],
  ])('never records over a post when %s meanwhile', async (_, change) => {
    const { post, queue, mtproto, converge, from, to } = setup();
    mtproto.editScheduledMessagesDate.mockImplementationOnce(() => {
      queue.set('11', iso(to)).set('12', iso(to));
      Object.assign(post, change);
      return Promise.resolve();
    });

    await converge();
    expect(post).toMatchObject({
      ...change,
      scheduledAt: from,
      scheduleCheckAt: now,
    });
  });

  it('never lets an older pass write over a newer request back to the same time (ABA)', async () => {
    const { post, queue, mtproto, converge, from, to } = setup();
    const t2 = at(180 * minute);
    mtproto.getScheduledHistory.mockImplementationOnce(() => {
      // Meanwhile: a request to T2 moves Telegram there, then one back to T1.
      queue.set('11', iso(t2)).set('12', iso(t2));
      post.scheduleTargetAt = to;
      post.scheduleIntentRevision = 3;
      post.scheduleCheckAt = now;
      return Promise.resolve([
        { id: '11', date: iso(to) },
        { id: '12', date: iso(to) },
      ]);
    });

    await converge();
    // The stale pass saw T1 and must not record it: Telegram shows T2.
    expect(post).toMatchObject({ scheduledAt: from, scheduleCheckAt: now });
    expect(mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
  });

  it('sends nothing to Telegram while another operation claims the post', async () => {
    const { post, mtproto, converge } = setup({
      deliveryClaimOwner: 'native-cancel:x',
    });

    await expect(converge()).resolves.toMatchObject({ state: 'PENDING' });
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
    expect(post.scheduleCheckAt).toEqual(at(MANAGED_POST_MOVE_RECHECK_MS));
  });

  it('records a refusal and reads again only after the long backoff', async () => {
    const { post, mtproto, converge, to } = setup();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('CHAT_ADMIN_REQUIRED'),
    );

    await converge();
    expect(post).toMatchObject({
      scheduleIntentError: 'CHAT_ADMIN_REQUIRED',
      scheduleCheckAt: at(MANAGED_POST_MOVE_REFUSED_RECHECK_MS),
    });

    // Rights restored: the next pass moves it and clears the error.
    jest.setSystemTime(at(MANAGED_POST_MOVE_REFUSED_RECHECK_MS));
    await expect(converge()).resolves.toMatchObject({ state: 'MOVED' });
    expect(post).toMatchObject({ scheduledAt: to, scheduleIntentError: null });
  });

  it('keeps reading an unread queue when no time was ever observed', async () => {
    const { post, mtproto, converge } = setup();
    post.scheduledAt = null;
    mtproto.getScheduledHistory.mockRejectedValue(new Error('timeout'));

    await converge();
    expect(post.scheduleCheckAt).toEqual(at(MANAGED_POST_MOVE_RECHECK_MS));
  });

  it('moves a kept native-replacement acknowledgement with the observed time', async () => {
    const acked = setup({ nativeRecoveryStatus: 'ACKED' });
    await acked.converge();
    expect(acked.recovery.scheduledAt).toEqual(acked.to);

    const none = setup();
    await none.converge();
    expect(none.recovery.scheduledAt).toEqual(none.from);
  });

  it('corrects a late edit to an earlier time of the chain, outside the pair', async () => {
    // Chain A -> B -> C: the post was at A, then B, and C is requested now.
    const a = at(30 * minute);
    const { post, queue, mtproto, converge, from, to } = setup({
      scheduleIntentTimes: [a, at(60 * minute), at(120 * minute)],
    });
    await converge();
    // The first last look is before A, the earliest time of the chain.
    expect(post.scheduleCheckAt).toEqual(finalCheck(a));

    // The edit to A, sent long ago, lands now.
    queue.set('11', iso(a)).set('12', iso(a));
    jest.setSystemTime(finalCheck(a));
    await expect(converge()).resolves.toMatchObject({ state: 'MOVED' });
    expect([...queue.values()]).toEqual([iso(to), iso(to)]);
    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(2);
    // Then the look before B, then before C.
    expect(post.scheduleCheckAt).toEqual(finalCheck(from));
  });

  it('records an unusable account and reads it again only after the long pause', async () => {
    const { post, access, mtproto, converge } = setup();
    access.connectedAccount.mockRejectedValue(new Error('disconnected'));

    await expect(converge()).resolves.toMatchObject({ state: 'PENDING' });
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(post).toMatchObject({
      scheduleIntentError: 'The Telegram account of the post is not usable.',
      scheduleCheckAt: at(MANAGED_POST_MOVE_REFUSED_RECHECK_MS),
    });

    // Within the pause of the cutoff nothing more is planned.
    jest.setSystemTime(at(45 * minute));
    await converge();
    expect(post.scheduleCheckAt).toBeNull();
  });

  it('records a post without an MTProto source and plans nothing', async () => {
    const { post, access, mtproto, converge } = setup({ sourceType: 'BOT' });

    await converge();
    expect(access.connectedAccount).not.toHaveBeenCalled();
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(post).toMatchObject({
      scheduleIntentError: 'The scheduled post has no MTProto source.',
      scheduleCheckAt: null,
    });
  });

  it('converges a target with a fraction of a second in one edit', async () => {
    const { post, mtproto, converge, to } = setup();
    post.scheduleTargetAt = new Date(to.getTime() + 500);

    // A pass at every planned check, up to the target.
    for (let pass = 0; pass < 30 && post.scheduleCheckAt; pass += 1) {
      jest.setSystemTime(post.scheduleCheckAt as Date);
      await expect(converge()).resolves.toMatchObject({ state: 'MOVED' });
    }
    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(1);
    expect(post).toMatchObject({ scheduledAt: to, scheduleCheckAt: null });
  });

  it.each([
    [
      'a 4xx answer',
      new errors.RPCError('CHANNEL_PRIVATE', {} as never, 400),
      MANAGED_POST_MOVE_REFUSED_RECHECK_MS,
      'CHANNEL_PRIVATE',
    ],
    [
      'a revoked session',
      new Error('AUTH_KEY_UNREGISTERED'),
      MANAGED_POST_MOVE_REFUSED_RECHECK_MS,
      'AUTH_KEY_UNREGISTERED',
    ],
    [
      'a FLOOD_WAIT passed on as a plain error',
      new Error('FLOOD_WAIT_1200'),
      1200_000,
      'FLOOD_WAIT_1200',
    ],
    [
      'a FLOOD_WAIT longer than the pause',
      new errors.FloodWaitError({ request: {}, capture: 1800 }),
      1800_000,
      'Please wait 1800 seconds',
    ],
  ])(
    'treats %s on reading as a refusal with a pause',
    async (_, error, pause, message) => {
      const { post, mtproto, converge } = setup();
      mtproto.getScheduledHistory.mockRejectedValue(error);

      await expect(converge()).resolves.toMatchObject({ state: 'PENDING' });
      expect(mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
      expect(post.scheduleCheckAt).toEqual(at(pause));
      expect(post.scheduleIntentError).toContain(message);
    },
  );

  it('pauses a refused edit for at least its flood wait', async () => {
    const { post, mtproto, converge } = setup();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('FLOOD', {
        cause: new errors.FloodWaitError({ request: {}, capture: 1800 }),
      }),
    );

    await converge();
    expect(post).toMatchObject({
      scheduleIntentError: 'FLOOD',
      scheduleCheckAt: at(1800_000),
    });
  });

  it('records that part of an album left the queue and plans nothing', async () => {
    const { post, queue, mtproto, converge } = setup();
    queue.delete('12');

    await converge();
    expect(mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
    expect(post).toMatchObject({
      scheduleIntentError: 'Part of the post left the scheduled queue.',
      scheduleCheckAt: null,
    });
  });

  it('clears the error when a refused edit nevertheless shows the target', async () => {
    const { post, queue, mtproto, converge, to } = setup({
      scheduleIntentError: 'CHAT_ADMIN_REQUIRED',
    });
    mtproto.editScheduledMessagesDate.mockImplementationOnce(() => {
      queue.set('11', iso(to)).set('12', iso(to));
      return Promise.reject(
        new TelegramScheduledMoveRefused('MESSAGE_ID_INVALID'),
      );
    });

    await expect(converge()).resolves.toMatchObject({ state: 'MOVED' });
    expect(post.scheduleIntentError).toBeNull();
  });

  it('does nothing for a post without an intent or a deleted one', async () => {
    const none = setup({ scheduleTargetAt: null });
    await expect(none.converge()).resolves.toBeNull();

    const deleted = setup();
    deleted.stored.exists = false;
    await expect(deleted.converge()).resolves.toBeNull();

    for (const { mtproto, prisma } of [none, deleted]) {
      expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
      expect(prisma.telegramManagedPost.updateMany).not.toHaveBeenCalled();
    }
  });

  it('ends the intent and its chain once the post is published', async () => {
    const { post, mtproto, converge } = setup({
      status: 'PUBLISHED',
      scheduleIntentError: 'CHAT_ADMIN_REQUIRED',
    });

    await expect(converge()).resolves.toBeNull();
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(post).toMatchObject({
      scheduleTargetAt: null,
      scheduleCheckAt: null,
      scheduleIntentError: null,
      scheduleIntentTimes: [],
    });
  });

  it.each(['FAILED', 'DRAFT', 'PUBLISHING'])(
    'stops reading a %s post without recording an error',
    async (status) => {
      const { post, mtproto, converge, to } = setup({ status });

      await expect(converge()).resolves.toBeNull();
      expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
      expect(post).toMatchObject({
        scheduleTargetAt: to,
        scheduleCheckAt: null,
        scheduleIntentError: null,
      });
    },
  );
});
