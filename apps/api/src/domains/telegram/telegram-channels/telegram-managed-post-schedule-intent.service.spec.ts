import { BadRequestException } from '@nestjs/common';
import { errors } from 'telegram';
import { TelegramScheduledMoveRefused } from '@api/telegram/shared/mtproto/telegram-mtproto-scheduled-move';
import {
  MANAGED_POST_MOVE_CUTOFF_MS,
  MANAGED_POST_MOVE_RECHECK_MS,
  MANAGED_POST_MOVE_REFUSED_RECHECK_MS,
  MANAGED_POST_MOVES_PER_WAKE,
} from './telegram-managed-post-schedule-intent.service';
import {
  at,
  iso,
  minute,
  now,
  setup,
} from './__fixtures__/managed-post-move.fixture';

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
      error: null,
      edited: true,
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

  it('reads the whole album after Telegram refuses an edit following a successful edit', async () => {
    const { post, queue, mtproto, converge, from, to } = setup();
    mtproto.editScheduledMessagesDate.mockImplementationOnce(
      ({ scheduleAt }: { scheduleAt: Date }) => {
        queue.set('11', iso(scheduleAt));
        return Promise.reject(
          new TelegramScheduledMoveRefused('CHAT_ADMIN_REQUIRED'),
        );
      },
    );

    await expect(converge()).resolves.toMatchObject({
      state: 'PENDING',
      scheduledAt: null,
      error: 'CHAT_ADMIN_REQUIRED',
    });
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(2);
    expect([...queue.values()]).toEqual([iso(to), iso(from)]);
    expect(post.scheduledAt).toEqual(from);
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
    access.connectedAccount.mockRejectedValue(
      new BadRequestException('Telegram user account is not connected'),
    );

    await expect(converge()).resolves.toMatchObject({
      state: 'PENDING',
      error: 'The Telegram account of the post is not usable.',
    });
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

  it.each([
    ['FAILED', at(MANAGED_POST_MOVE_REFUSED_RECHECK_MS)],
    ['PUBLISHING', at(MANAGED_POST_MOVE_REFUSED_RECHECK_MS)],
    ['DRAFT', null],
  ])(
    'reads nothing of a %s post and records no error',
    async (status, check) => {
      const { post, mtproto, converge, to } = setup({ status });

      await expect(converge()).resolves.toMatchObject({ state: 'PENDING' });
      expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
      // A post that may return to SCHEDULED is looked at again later.
      expect(post).toMatchObject({
        scheduleTargetAt: to,
        scheduleCheckAt: check,
        scheduleIntentError: null,
      });
    },
  );

  it('retries soon, without an error, when the account lookup fails otherwise', async () => {
    const { post, access, mtproto, converge } = setup();
    access.connectedAccount.mockRejectedValue(new Error('connection reset'));

    await converge();
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(post).toMatchObject({
      scheduleIntentError: null,
      scheduleCheckAt: at(MANAGED_POST_MOVE_RECHECK_MS),
    });
  });

  it('waits for a claim to expire before reading again', async () => {
    const { post, mtproto, converge } = setup({
      deliveryClaimOwner: 'native-cancel:x',
      deliveryClaimExpiresAt: at(10 * minute),
    });

    await converge();
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(post.scheduleCheckAt).toEqual(at(10 * minute));
  });

  it.each([
    [false, 1],
    [true, 0],
  ])(
    'yields to a publication of the same account (busy: %s)',
    async (busy, reads) => {
      const { post, account, mtproto, converge, from } = setup();
      account.sending = busy;

      await converge();
      expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(reads * 2);
      if (busy)
        expect(post).toMatchObject({
          scheduledAt: from,
          scheduleCheckAt: at(MANAGED_POST_MOVE_RECHECK_MS),
          scheduleIntentError: null,
        });
    },
  );

  it('does not read again an account Telegram has just told to wait', async () => {
    const { mtproto, converge } = setup();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('FLOOD', {
        cause: new errors.FloodWaitError({ request: {}, capture: 1800 }),
      }),
    );

    // What applied before the wait is unknown: no time is recorded.
    await expect(converge()).resolves.toMatchObject({
      error: 'FLOOD',
      scheduledAt: null,
      edited: true,
    });
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(1);
  });
});

describe('TelegramManagedPostScheduleIntentService flood waits and the wake', () => {
  beforeEach(() =>
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] }),
  );
  afterEach(() => jest.useRealTimers());
  const floodOn = (seconds: number) =>
    new TelegramScheduledMoveRefused('FLOOD', {
      cause: new errors.FloodWaitError({ request: {}, capture: seconds }),
    });

  it('repairs an album cut by a short flood wait well before a near cutoff', async () => {
    // A move 13 -> 30 minutes ahead: the cutoff is 11 minutes away.
    const old = at(13 * minute);
    const target = at(30 * minute);
    const { post, queue, mtproto, converge } = setup({
      scheduledAt: old,
      scheduleTargetAt: target,
      scheduleIntentTimes: [old, target],
    });
    queue.set('11', iso(old)).set('12', iso(old));
    mtproto.editScheduledMessagesDate.mockImplementationOnce(() => {
      queue.set('11', iso(target));
      return Promise.reject(floodOn(30));
    });

    await converge();
    // Read again once the 30-second wait is over (at least a minute).
    expect(post.scheduleCheckAt).toEqual(at(MANAGED_POST_MOVE_RECHECK_MS));
    jest.setSystemTime(post.scheduleCheckAt as Date);
    await expect(converge()).resolves.toMatchObject({ state: 'MOVED' });
    expect([...queue.values()]).toEqual([iso(target), iso(target)]);
  });

  it('defers the other moves of the account until the flood wait is over', async () => {
    const { deferrals, mtproto, converge } = setup();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(floodOn(1800));

    await converge();
    // The end of the wait, this post, its account.
    const end = iso(at(1800_000));
    expect(deferrals).toEqual([[end, 'post-1', 'account-1', end]]);
  });

  it('keeps the pass when deferring the account fails', async () => {
    const { post, prisma, mtproto, converge } = setup();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(floodOn(1800));
    prisma.$executeRaw.mockRejectedValueOnce(new Error('deadlock detected'));

    await expect(converge()).resolves.toMatchObject({ error: 'FLOOD' });
    // Its own wait is recorded; the others meet it with one read each.
    expect(post.scheduleCheckAt).toEqual(at(1800_000));
  });

  it('defers nothing after a refusal without a flood wait', async () => {
    const { deferrals, mtproto, converge } = setup();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('CHAT_ADMIN_REQUIRED'),
    );

    await converge();
    expect(deferrals).toEqual([]);
  });

  it('converges the due moves of a wake, at most a few, oldest first', async () => {
    const { service, prisma, mtproto } = setup();

    await expect(service.convergeDue()).resolves.toBe(1);
    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(1);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { scheduleCheckAt: 'asc' },
        take: MANAGED_POST_MOVES_PER_WAKE,
      }),
    );
  });

  it('reads the queue of a channel once per wake and sees its own edit', async () => {
    const { service, post, mtproto, queue, to } = setup();
    const queues = new Map();

    // First move: one queue read, one edit, a lookup of its own messages.
    await service.converge('workspace-1', 'post-1', { queues });
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(1);
    expect(mtproto.getScheduledMessagesByIds).toHaveBeenCalledTimes(1);
    // Next move of the channel in the same wake: no read, and the cache
    // shows the edit, so nothing is edited again.
    post.scheduleCheckAt = now;
    await expect(
      service.converge('workspace-1', 'post-1', { queues }),
    ).resolves.toMatchObject({ state: 'MOVED' });
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(1);
    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(1);
    expect([...queue.values()]).toEqual([iso(to), iso(to)]);
  });

  it('N moves of one channel without edits make one read in total', async () => {
    const { service, post, mtproto, queue, to } = setup();
    // Telegram already shows the target: each move only looks.
    queue.set('11', iso(to)).set('12', iso(to));
    const queues = new Map();

    for (let move = 0; move < 3; move += 1) {
      post.scheduleCheckAt = now;
      await service.converge('workspace-1', 'post-1', { queues });
    }
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(1);
  });

  it('convergeDue: several moves of one channel share the wake read', async () => {
    const { service, post, prisma, mtproto, queue, to } = setup();
    queue.set('11', iso(to)).set('12', iso(to));
    // Three due moves of the channel in one wake, none needs an edit.
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce(
      ['post-1', 'post-2', 'post-3'].map((id) => ({
        id,
        workspaceId: 'workspace-1',
      })),
    );

    // Moves 2 and 3 are no longer due once the row is rechecked; they must
    // not read either way. Telegram is read once for the channel.
    await service.convergeDue();
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(1);
    expect(post.scheduleCheckAt).not.toEqual(now);
  });

  it('convergeDue: N different moves of one channel read the queue once and each edit shows to the next', async () => {
    const { service, post, prisma, mtproto, queue, from, to } = setup();
    const ids = [['21'], ['22'], ['23']];
    ids.flat().forEach((id) => queue.set(id, iso(from)));
    // Each move starts from the post as it was due; the stored row of the
    // first move must not change the others.
    const due = { ...post };
    jest.spyOn(service as never, 'load').mockImplementation(
      (_w: string, id: string) =>
        Promise.resolve({
          ...due,
          id,
          telegramScheduledMessageIds: ids[Number(id.slice(-1)) - 1],
        }) as never,
    );
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce(
      ['post-1', 'post-2', 'post-3'].map((id) => ({
        id,
        workspaceId: 'workspace-1',
      })),
    );

    await service.convergeDue();
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(1);
    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(3);
    expect(ids.flat().map((id) => queue.get(id))).toEqual([
      iso(to),
      iso(to),
      iso(to),
    ]);
  });

  it('does not keep a failed read for the next move of the wake', async () => {
    const { service, mtproto } = setup();
    const queues = new Map();
    mtproto.getScheduledHistory.mockRejectedValueOnce(new Error('timeout'));

    await service.converge('workspace-1', 'post-1', { queues });
    await new Promise((resolve) => setImmediate(resolve));
    expect(queues.size).toBe(0);
  });

  it('clears the intent of a post published after its last look', async () => {
    // A moved post has no read-back planned after its last look.
    const { service, post, mtproto } = setup({
      status: 'PUBLISHED',
      scheduleCheckAt: null,
    });

    await expect(service.clearPublished()).resolves.toBe(1);
    expect(post).toMatchObject({
      scheduleTargetAt: null,
      scheduleCheckAt: null,
      scheduleIntentError: null,
      scheduleIntentTimes: [],
    });
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
  });

  it('makes older writes stale and never fails the run when clearing fails', async () => {
    const { service, post, prisma } = setup({
      status: 'PUBLISHED',
      scheduleIntentRevision: 4,
    });
    await service.clearPublished();
    expect(post.scheduleIntentRevision).toBe(5);

    prisma.telegramManagedPost.updateMany.mockRejectedValueOnce(
      new Error('connection reset'),
    );
    await expect(service.clearPublished()).resolves.toBe(0);
  });

  it('leaves the intent of a post still scheduled', async () => {
    const { service, post } = setup();

    await expect(service.clearPublished()).resolves.toBe(0);
    expect(post.scheduleTargetAt).not.toBeNull();
  });

  it('reads nothing of a move that is not due', async () => {
    const { service, prisma, mtproto } = setup({
      scheduleCheckAt: at(minute),
    });

    await expect(service.convergeDue()).resolves.toBe(0);
    // Not even listed, so it takes no place of a due one.
    expect(prisma.telegramManagedPost.findFirst).not.toHaveBeenCalled();
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
  });

  it('skips a move deferred after the wake listed it', async () => {
    const { service, post, prisma, mtproto } = setup();
    prisma.telegramManagedPost.findMany.mockImplementationOnce(() => {
      const listed = [{ id: post.id, workspaceId: post.workspaceId }];
      // Another move of the account met a flood wait meanwhile.
      post.scheduleCheckAt = at(30 * minute);
      return Promise.resolve(listed);
    });

    await expect(service.convergeDue()).resolves.toBe(0);
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
  });

  it('lists batch after batch within the budget, each move once', async () => {
    const { service, post, prisma, mtproto } = setup();
    const listed = { id: post.id, workspaceId: post.workspaceId };
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce([listed]);
    // The move fails and stays due: not tried again in the same wake.
    prisma.telegramManagedPost.findFirst.mockRejectedValueOnce(
      new Error('connection reset'),
    );

    await expect(service.convergeDue()).resolves.toBe(0);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledTimes(2);
    const [[second]] = prisma.telegramManagedPost.findMany.mock.calls.slice(
      -1,
    ) as [[{ where: { id?: unknown } }]];
    expect(second.where.id).toEqual({ notIn: ['post-1'] });
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
  });

  it('goes on after one move fails, and starts none past the budget', async () => {
    const { service, post, prisma, mtproto } = setup();
    const listed = [{ id: post.id, workspaceId: post.workspaceId }];
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce([
      ...listed,
      ...listed,
    ]);
    prisma.telegramManagedPost.findFirst.mockRejectedValueOnce(
      new Error('connection reset'),
    );
    await expect(service.convergeDue()).resolves.toBe(1);

    prisma.telegramManagedPost.findMany.mockResolvedValueOnce([
      ...listed,
      ...listed,
    ]);
    post.scheduleCheckAt = now;
    mtproto.getScheduledHistory.mockImplementation(() => {
      // Each move takes over a minute.
      jest.advanceTimersByTime(61_000);
      return Promise.resolve([]);
    });
    prisma.telegramManagedPost.findFirst.mockClear();
    await expect(service.convergeDue()).resolves.toBe(1);
    // One load and one priority query: the second move is not even loaded.
    expect(prisma.telegramManagedPost.findFirst).toHaveBeenCalledTimes(2);
  });
});
