import { BadRequestException, ConflictException } from '@nestjs/common';
import { errors } from 'telegram';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { TelegramScheduledMoveRefused } from '@api/telegram/shared/mtproto/telegram-mtproto-scheduled-move';
import {
  MANAGED_POST_MOVE_RECHECK_MS,
  MANAGED_POST_MOVE_REFUSED_RECHECK_MS,
} from './telegram-managed-post-schedule-intent.service';
import {
  MANAGED_POST_MOVE_MARGIN_MS,
  MANAGED_POST_MOVE_TIMES_LIMIT,
} from './telegram-managed-post-move-request.service';
import {
  at,
  iso,
  minute,
  now,
  type Row,
  setup,
} from './__fixtures__/managed-post-move.fixture';

jest.mock('../../../common/scheduled-task-wake-notifier', () => ({
  notifyScheduledTaskDueWorkChanged: jest.fn(),
}));

describe('TelegramManagedPostMoveRequestService.request', () => {
  beforeEach(() =>
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] }),
  );
  afterEach(() => {
    jest.useRealTimers();
    jest.mocked(notifyScheduledTaskDueWorkChanged).mockClear();
  });
  const fresh = (overrides: Row = {}) =>
    setup({
      scheduleTargetAt: null,
      scheduleCheckAt: null,
      scheduleIntentTimes: [],
      ...overrides,
    });

  it('refuses moving a target past a scheduled dependent', async () => {
    const h = fresh();
    h.prisma.telegramManagedPost.findMany.mockResolvedValueOnce([
      {
        id: 'dependent',
        title: 'Dependent post',
        text: '[target](tg-post:post-1)',
      },
    ] as never);
    await expect(h.request()).rejects.toThrow('Dependent post');
    expect(h.mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
  });

  it('stores the intent and its chain, moves in place and looks once more a minute later', async () => {
    const { post, queue, request, from, to } = fresh();

    await expect(request()).resolves.toEqual({
      state: 'MOVED',
      scheduledAt: to,
      targetAt: to,
      error: null,
      edited: true,
    });
    expect([...queue.values()]).toEqual([iso(to), iso(to)]);
    expect(post).toMatchObject({
      scheduledAt: to,
      scheduleTargetAt: to,
      scheduleCheckAt: at(MANAGED_POST_MOVE_RECHECK_MS),
      scheduleIntentRevision: 2,
      scheduleIntentTimes: [from, to],
    });
  });

  it.each([
    ['the new time on the margin', MANAGED_POST_MOVE_MARGIN_MS, 120, false],
    [
      'the new time 1 s inside',
      MANAGED_POST_MOVE_MARGIN_MS - 1_000,
      120,
      false,
    ],
    ['the new time 1 s past', MANAGED_POST_MOVE_MARGIN_MS + 1_000, 120, true],
    ['the current time on the margin', 120, MANAGED_POST_MOVE_MARGIN_MS, false],
    [
      'the current time 1 s inside',
      120,
      MANAGED_POST_MOVE_MARGIN_MS - 1_000,
      false,
    ],
    [
      'the current time 1 s past',
      120,
      MANAGED_POST_MOVE_MARGIN_MS + 1_000,
      true,
    ],
  ])(
    'with %s, admits a move only beyond ten minutes',
    async (_, target, current, admitted) => {
      // Whole minutes are written as minutes, margins as milliseconds.
      const ms = (value: number) => (value === 120 ? value * minute : value);
      const { post, request, mtproto } = fresh({
        scheduledAt: at(ms(current)),
      });
      const before = { ...post };
      const result = request(at(ms(target)), at(ms(current)));

      if (admitted)
        await expect(result).resolves.toMatchObject({ state: 'MOVED' });
      else {
        await expect(result).rejects.toThrow(BadRequestException);
        expect(post).toEqual(before);
        expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
      }
    },
  );

  it('rounds the requested time to whole seconds', async () => {
    const { post, request, to } = fresh();

    await expect(request(new Date(to.getTime() + 456))).resolves.toMatchObject({
      state: 'MOVED',
      scheduledAt: to,
    });
    expect(post.scheduleTargetAt).toEqual(to);
  });

  it('refuses while Telegram still holds a time inside the margin', async () => {
    // A pending target far ahead, but Telegram still shows nine minutes.
    const { post, request, mtproto } = fresh({
      scheduledAt: at(9 * minute),
      scheduleTargetAt: at(60 * minute),
    });
    const before = { ...post };

    await expect(request(at(120 * minute), at(60 * minute))).rejects.toThrow(
      ConflictException,
    );
    expect(post).toEqual(before);
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
  });

  it(`refuses a chain beyond ${MANAGED_POST_MOVE_TIMES_LIMIT} future times`, async () => {
    const chain = Array.from(
      { length: MANAGED_POST_MOVE_TIMES_LIMIT - 1 },
      (_, i) => at((30 + i) * minute),
    );
    const { post, request } = fresh({ scheduleIntentTimes: chain });
    const before = { ...post };

    await expect(request()).rejects.toThrow(BadRequestException);
    expect(post).toEqual(before);

    // Past times no longer count: the same chain an hour later is accepted.
    jest.setSystemTime(at(40 * minute));
    const later = fresh({ scheduleIntentTimes: chain });
    await expect(later.request()).resolves.toMatchObject({ state: 'MOVED' });
    expect(later.post.scheduleIntentTimes).not.toContainEqual(at(30 * minute));
  });

  it('withdraws the request when Telegram refuses and nothing moved', async () => {
    const { post, mtproto, request, from } = fresh();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('CHAT_ADMIN_REQUIRED'),
    );

    await expect(request()).rejects.toThrow('CHAT_ADMIN_REQUIRED');
    expect(post).toMatchObject({
      scheduledAt: from,
      scheduleTargetAt: null,
      scheduleCheckAt: null,
      scheduleIntentError: null,
      scheduleIntentTimes: [],
      // A pass of the withdrawn request can no longer write.
      scheduleIntentRevision: 3,
    });
  });

  it('withdraws to the previous pending target when a further move is refused', async () => {
    const pending = at(90 * minute);
    const { post, mtproto, request, to } = fresh({
      scheduleTargetAt: pending,
      scheduleCheckAt: at(5 * minute),
      scheduleIntentTimes: [at(60 * minute), pending],
    });
    mtproto.getScheduledHistory.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('CHANNEL_PRIVATE'),
    );

    await expect(request(to, pending)).rejects.toThrow('CHANNEL_PRIVATE');
    // The previous intent stands and waits out this refusal's pause.
    expect(post).toMatchObject({
      scheduleTargetAt: pending,
      scheduleCheckAt: at(MANAGED_POST_MOVE_REFUSED_RECHECK_MS),
      scheduleIntentTimes: [at(60 * minute), pending],
    });
  });

  it('keeps the request, with its error, when part of the album moved', async () => {
    const { post, queue, mtproto, request, to } = fresh();
    mtproto.editScheduledMessagesDate.mockImplementationOnce(
      ({ scheduleAt }: { scheduleAt: Date }) => {
        queue.set('11', iso(scheduleAt));
        return Promise.reject(
          new TelegramScheduledMoveRefused('MESSAGE_ID_INVALID'),
        );
      },
    );

    await expect(request()).resolves.toMatchObject({
      state: 'PENDING',
      error: 'MESSAGE_ID_INVALID',
    });
    // reconcile_due repairs the split album as a whole, after the pause.
    expect(post).toMatchObject({
      scheduleTargetAt: to,
      scheduleIntentError: 'MESSAGE_ID_INVALID',
      scheduleCheckAt: at(MANAGED_POST_MOVE_REFUSED_RECHECK_MS),
    });
  });

  it('keeps the request when a flood wait cut the album, without reading back', async () => {
    const { post, queue, mtproto, request, from, to } = fresh();
    mtproto.editScheduledMessagesDate.mockImplementationOnce(
      ({ scheduleAt }: { scheduleAt: Date }) => {
        // The first message moved; the second one met a flood wait.
        queue.set('11', iso(scheduleAt));
        return Promise.reject(
          new TelegramScheduledMoveRefused('FLOOD', {
            cause: new errors.FloodWaitError({ request: {}, capture: 1800 }),
          }),
        );
      },
    );

    await expect(request()).resolves.toMatchObject({
      state: 'PENDING',
      error: 'FLOOD',
    });
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(1);
    // Repaired as a whole after the flood wait; nothing recorded as moved.
    expect(post).toMatchObject({
      scheduledAt: from,
      scheduleTargetAt: to,
      scheduleIntentError: 'FLOOD',
      scheduleCheckAt: at(1800_000),
    });
  });

  it('never restores an intent onto a post published while the request was refused', async () => {
    const pending = at(90 * minute);
    const { post, service, mtproto, request, to } = fresh({
      scheduleTargetAt: pending,
      scheduleCheckAt: at(5 * minute),
      scheduleIntentTimes: [at(60 * minute), pending],
    });
    mtproto.getScheduledHistory.mockImplementationOnce(async () => {
      // Published meanwhile; reconcile_due clears what is left of the intent.
      post.status = 'PUBLISHED';
      await service.clearPublished();
      throw new TelegramScheduledMoveRefused('CHANNEL_PRIVATE');
    });

    await expect(request(to, pending)).rejects.toThrow('being sent or changed');
    expect(post).toMatchObject({
      status: 'PUBLISHED',
      scheduleTargetAt: null,
      scheduleCheckAt: null,
      scheduleIntentTimes: [],
    });
  });

  it('reports a conflict, not a refusal, when a newer request took over', async () => {
    const { post, prisma, mtproto, request } = fresh();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('CHAT_ADMIN_REQUIRED'),
    );
    const read = prisma.telegramManagedPost.findFirst.getMockImplementation()!;
    prisma.telegramManagedPost.findFirst.mockImplementation((args) => {
      // A newer request lands before this one is withdrawn.
      if ((args as { select?: object } | undefined)?.select)
        post.scheduleIntentRevision = 9;
      return read(args);
    });

    await expect(request()).rejects.toThrow('being sent or changed');
    expect(post.scheduleIntentRevision).toBe(9);
  });

  it('leaves the move to reconcile_due when the account publishes soon', async () => {
    const { post, account, mtproto, request, from, to } = fresh();
    account.sending = true;

    await expect(request()).resolves.toMatchObject({
      state: 'PENDING',
      targetAt: to,
      error: null,
    });
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(post).toMatchObject({
      scheduledAt: from,
      scheduleTargetAt: to,
      scheduleCheckAt: at(MANAGED_POST_MOVE_RECHECK_MS),
    });
  });

  it.each([
    ['is being sent', { status: 'PUBLISHING' }],
    ['is owned by another operation', { deliveryClaimOwner: 'reschedule:x' }],
    ['has an uncertain send', { uncertainSend: true }],
    [
      'has a native replacement in preparation',
      { nativeRecoveryStatus: 'PREPARED' },
    ],
    [
      'has an uncertain native replacement',
      { nativeRecoveryStatus: 'STARTED' },
    ],
    ['has an unverified Telegram state', { telegramRemoteStatus: 'UNKNOWN' }],
    ['has no verified Telegram IDs', { telegramScheduledMessageIds: [] }],
  ])('refuses a post that %s and touches nothing', async (_, overrides) => {
    const { post, mtproto, request } = fresh(overrides);
    const before = { ...post };

    await expect(request()).rejects.toThrow(ConflictException);
    expect(post).toEqual(before);
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
  });

  it('refuses a request when other requests changed the post meanwhile (ABA)', async () => {
    const { post, prisma, request, mtproto, from } = fresh();
    prisma.telegramManagedPost.findFirst.mockImplementationOnce(() => {
      const read = { ...post };
      // Two other requests land: elsewhere, then back to this caller's time.
      post.scheduleTargetAt = from;
      post.scheduleIntentRevision = 3;
      return Promise.resolve(read);
    });

    await expect(request()).rejects.toThrow(ConflictException);
    expect(post).toMatchObject({
      scheduleTargetAt: from,
      scheduleIntentRevision: 3,
    });
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
  });

  it('clears an earlier refusal with a new request', async () => {
    const { post, account, request } = fresh({
      scheduleIntentError: 'CHAT_ADMIN_REQUIRED',
    });
    account.sending = true;

    await expect(request()).resolves.toMatchObject({ state: 'PENDING' });
    expect(post).toMatchObject({
      scheduleIntentError: null,
      scheduleIntentRevision: 2,
    });
  });

  it('accepts a new request from the pending target, not from a stale time', async () => {
    const { post, request, to, from } = fresh();
    await request();
    const later = at(180 * minute);

    await expect(request(later, from)).rejects.toThrow(ConflictException);
    await expect(request(later, to)).resolves.toMatchObject({ state: 'MOVED' });
    expect(post).toMatchObject({
      scheduleTargetAt: later,
      scheduleIntentTimes: [from, to, later],
    });
  });

  it('refuses to move a folder VP delivery here', async () => {
    const { post, request } = fresh({
      scheduleMode: 'LOCAL',
      telegramScheduledMessageIds: [],
      folderDelivery: true,
    });
    const before = { ...post };

    await expect(request()).rejects.toThrow(ConflictException);
    expect(post).toEqual(before);
  });

  it('moves a local schedule in one conditional write', async () => {
    const { post, request, mtproto, to } = fresh({
      scheduleMode: 'LOCAL',
      telegramScheduledMessageIds: [],
      sourceType: 'BOT',
    });

    await expect(request()).resolves.toMatchObject({
      state: 'MOVED',
      scheduledAt: to,
    });
    expect(post.scheduledAt).toEqual(to);
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    // publish_due is re-armed for the new, possibly earlier, time.
    expect(notifyScheduledTaskDueWorkChanged).toHaveBeenCalledWith(
      'telegram.managed_posts.reconcile_due',
    );
  });
});
