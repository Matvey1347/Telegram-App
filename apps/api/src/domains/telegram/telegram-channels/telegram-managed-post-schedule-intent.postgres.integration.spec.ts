import { randomUUID } from 'node:crypto';
import { type Prisma, PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { errors } from 'telegram';
import { TelegramScheduledMoveRefused } from '@api/telegram/shared/mtproto/telegram-mtproto-scheduled-move';
import { TelegramManagedPostScheduleIntentService } from './telegram-managed-post-schedule-intent.service';
import { TelegramManagedPostMoveRequestService } from './telegram-managed-post-move-request.service';
import { DueTaskSchedule } from '../../operations/scheduled-tasks/due-task-schedule';

// Explicit opt-in only. This suite never reads deployment configuration or starts Nest workers.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Schedule intent convergence with real PostgreSQL', () => {
  let db: PrismaClient;
  let otherDb: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let channelId: string;
  let postId: string;
  const hour = 3_600_000;
  const from = new Date(Math.floor(Date.now() / 1000) * 1000 + hour);
  const to = new Date(from.getTime() + hour);
  let queue: Map<string, string>;

  const mtproto = {
    getScheduledHistory: jest.fn(() =>
      Promise.resolve([...queue].map(([id, date]) => ({ id, date }))),
    ),
    getScheduledMessagesByIds: jest.fn(
      ({ messageIds }: { messageIds: string[] }) =>
        Promise.resolve(
          messageIds.flatMap((id) =>
            queue.has(id) ? [{ id, date: queue.get(id)! }] : [],
          ),
        ),
    ),
    editScheduledMessagesDate: jest.fn(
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
  };
  const access = {
    connectedAccount: () => Promise.resolve({ id: 'account' }),
    accountCredentials: () => ({ apiId: '1', apiHash: 'h', session: 's' }),
    mtprotoChannelReference: () => ({ username: 'test' }),
  };
  const service = () =>
    new TelegramManagedPostScheduleIntentService(
      db as never,
      access as never,
      mtproto as never,
    );
  const read = () =>
    db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !['postgresql:', 'postgres:'].includes(target.protocol)
    )
      throw new Error(
        'Publication PostgreSQL tests require an explicitly configured localhost database',
      );
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    otherDb = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), otherDb.$connect()]);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    const fixtureId = randomUUID();
    const user = await db.user.create({
      data: {
        email: `schedule-intent-${fixtureId}@example.invalid`,
        name: 'Schedule intent fixture',
        passwordHash: 'unusable-test-fixture',
      },
    });
    userId = user.id;
    workspaceId = (
      await db.workspace.create({ data: { name: `Intent ${fixtureId}` } })
    ).id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'admin' },
    });
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Isolated test channel',
          autoSyncEnabled: false,
          assignedMemberId: member.id,
        },
      })
    ).id;
    postId = (
      await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          assignedMemberId: member.id,
          title: 'Scheduled test publication',
          text: 'Integration fixture only',
          status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE',
          sourceType: 'MTPROTO',
          sourceId: 'account-fixture',
          telegramRemoteStatus: 'SCHEDULED',
          telegramScheduledMessageIds: ['11', '12'],
          scheduledAt: from,
          scheduleTargetAt: to,
          scheduleCheckAt: new Date(),
          scheduleIntentRevision: 1,
          scheduleIntentTimes: [from, to],
        },
      })
    ).id;
    queue = new Map([
      ['11', from.toISOString()],
      ['12', from.toISOString()],
    ]);
  });

  afterEach(async () => {
    if (postId) {
      await db.telegramManagedPostNativeRecovery.deleteMany({
        where: { postId },
      });
      await db.telegramManagedPost.deleteMany({
        where: { id: postId, workspaceId },
      });
    }
    if (workspaceId)
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    if (userId) await db.user.deleteMany({ where: { id: userId } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), otherDb?.$disconnect()]);
  });

  it('records the observed time and moves an ACKED acknowledgement in one transaction', async () => {
    await db.telegramManagedPostNativeRecovery.create({
      data: {
        postId,
        workspaceId,
        channelId,
        sourceId: 'account-fixture',
        owner: 'native-replace:done',
        scheduledAt: from,
        oldMessageIds: ['1'],
        newMessageIds: ['11', '12'],
        status: 'ACKED',
      },
    });

    await expect(
      service().converge(workspaceId, postId),
    ).resolves.toMatchObject({
      state: 'MOVED',
    });

    const post = await read();
    expect(post.scheduledAt).toEqual(to);
    expect(post.scheduleTargetAt).toEqual(to);
    expect(post.scheduleCheckAt).not.toBeNull();
    const recovery =
      await db.telegramManagedPostNativeRecovery.findUniqueOrThrow({
        where: { postId },
      });
    expect(recovery.scheduledAt).toEqual(to);
  });

  it('leaves a newer intent written by another process untouched', async () => {
    const newer = new Date(to.getTime() + hour);
    const newerCheck = new Date(Date.now() + 5_000);
    mtproto.getScheduledHistory.mockImplementationOnce(async () => {
      await otherDb.telegramManagedPost.update({
        where: { id: postId },
        data: {
          scheduleTargetAt: newer,
          scheduleCheckAt: newerCheck,
          scheduleIntentRevision: { increment: 1 },
        },
      });
      return [...queue].map(([id, date]) => ({ id, date }));
    });

    await service().converge(workspaceId, postId);

    const post = await read();
    expect(post.scheduleTargetAt).toEqual(newer);
    expect(post.scheduleCheckAt).toEqual(newerCheck);
    expect(post.scheduledAt).toEqual(from);
  });

  it('ignores a stale pass after requests back to the same time (ABA)', async () => {
    const check = new Date(Date.now() + 5_000);
    mtproto.getScheduledHistory.mockImplementationOnce(async () => {
      const snapshot = [...queue].map(([id, date]) => ({ id, date }));
      // Another process: a request elsewhere, then one back to the same target.
      await otherDb.telegramManagedPost.update({
        where: { id: postId },
        data: {
          scheduleTargetAt: new Date(to.getTime() + hour),
          scheduleIntentRevision: { increment: 1 },
        },
      });
      await otherDb.telegramManagedPost.update({
        where: { id: postId },
        data: {
          scheduleTargetAt: to,
          scheduleCheckAt: check,
          scheduleIntentRevision: { increment: 1 },
        },
      });
      queue.set('11', from.toISOString()).set('12', from.toISOString());
      return snapshot;
    });
    mtproto.getScheduledHistory.mockImplementationOnce(() =>
      Promise.resolve([
        { id: '11', date: to.toISOString() },
        { id: '12', date: to.toISOString() },
      ]),
    );

    await service().converge(workspaceId, postId);

    const post = await read();
    expect(post.scheduleIntentRevision).toBe(3);
    expect(post.scheduleCheckAt).toEqual(check);
    expect(post.scheduledAt).toEqual(from);
  });

  it('never records over an operation that claimed the post meanwhile', async () => {
    mtproto.editScheduledMessagesDate.mockImplementationOnce(
      async ({ messageIds, scheduleAt }) => {
        messageIds.forEach((id) => queue.set(id, scheduleAt.toISOString()));
        await otherDb.telegramManagedPost.update({
          where: { id: postId },
          data: { deliveryClaimOwner: 'native-cancel:other' },
        });
      },
    );

    await service().converge(workspaceId, postId);

    const post = await read();
    expect(post.deliveryClaimOwner).toBe('native-cancel:other');
    expect(post.scheduledAt).toEqual(from);
  });

  it('corrects a late edit to the old time on the next pass', async () => {
    await service().converge(workspaceId, postId);
    queue.set('11', from.toISOString()).set('12', from.toISOString());

    await expect(
      service().converge(workspaceId, postId),
    ).resolves.toMatchObject({
      state: 'MOVED',
    });
    expect([...queue.values()]).toEqual([to.toISOString(), to.toISOString()]);
    expect((await read()).scheduledAt).toEqual(to);
  });

  it('ends the intent and clears its chain once the post is published', async () => {
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { status: 'PUBLISHED', scheduleIntentError: 'CHAT_ADMIN_REQUIRED' },
    });

    await expect(service().converge(workspaceId, postId)).resolves.toBeNull();

    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(await read()).toMatchObject({
      scheduleTargetAt: null,
      scheduleCheckAt: null,
      scheduleIntentError: null,
      scheduleIntentTimes: [],
    });
  });

  it('records a refusal and keeps the intent and its chain', async () => {
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('CHAT_ADMIN_REQUIRED'),
    );

    await service().converge(workspaceId, postId);

    const post = await read();
    expect(post).toMatchObject({
      scheduledAt: from,
      scheduleTargetAt: to,
      scheduleIntentError: 'CHAT_ADMIN_REQUIRED',
      scheduleIntentTimes: [from, to],
    });
    expect(post.scheduleCheckAt!.getTime()).toBeGreaterThan(
      Date.now() + 14 * 60_000,
    );
  });
  it('admits exactly one of two concurrent requests from the same time', async () => {
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        scheduleTargetAt: null,
        scheduleCheckAt: null,
        scheduleIntentTimes: [],
      },
    });
    const other = new TelegramManagedPostMoveRequestService(
      otherDb as never,
      new TelegramManagedPostScheduleIntentService(
        otherDb as never,
        access as never,
        mtproto as never,
      ),
    );
    const mine = new TelegramManagedPostMoveRequestService(
      db as never,
      service(),
    );
    const later = new Date(to.getTime() + hour);
    const results = await Promise.allSettled([
      mine.request({ workspaceId, postId, from, to }),
      other.request({ workspaceId, postId, from, to: later }),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    const post = await read();
    const winner = results[0].status === 'fulfilled' ? to : later;
    expect(post.scheduleTargetAt).toEqual(winner);
    expect(post.scheduledAt).toEqual(winner);
    expect(post.scheduleIntentTimes).toEqual([from, winner]);
  });

  const inMinutes = (minutes: number) =>
    new Date(Date.now() + minutes * 60_000);
  it.each([
    ['a local publication of the same account in three minutes', true, {}],
    ['one in ten minutes', false, { scheduledAt: inMinutes(10) }],
    ['one of another account', false, { sourceId: 'account-other' }],
    [
      'a publication of the same account sent under a live claim',
      true,
      {
        status: 'PUBLISHING',
        scheduledAt: inMinutes(30),
        deliveryClaimOwner: 'publish:x',
        deliveryClaimExpiresAt: inMinutes(2),
      },
    ],
    [
      'a publication whose claim expired',
      false,
      {
        status: 'PUBLISHING',
        deliveryClaimOwner: 'publish:x',
        deliveryClaimExpiresAt: inMinutes(-1),
      },
    ],
    [
      'a native schedule of the same account in three minutes',
      false,
      { scheduleMode: 'TELEGRAM_NATIVE' },
    ],
    [
      'a local retry of the same account in three minutes',
      true,
      {
        status: 'FAILED',
        scheduledAt: inMinutes(-60),
        deliveryAttemptCount: 1,
        deliveryNextAttemptAt: inMinutes(3),
      },
    ],
    [
      'a failed local post of a month ago',
      false,
      { status: 'FAILED', scheduledAt: inMinutes(-30 * 24 * 60) },
    ],
    [
      'a local post overdue by a month',
      false,
      { scheduledAt: inMinutes(-30 * 24 * 60) },
    ],
  ])('yields to %s: %s', async (_, yields, overrides) => {
    const source = await read();
    const local = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: source.assignedMemberId,
        title: 'Local publication',
        text: 'Integration fixture only',
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        sourceType: 'MTPROTO',
        sourceId: 'account-fixture',
        scheduledAt: inMinutes(3),
        ...(overrides as Partial<Prisma.TelegramManagedPostUncheckedCreateInput>),
      },
    });
    try {
      await service().converge(workspaceId, postId);
      expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(yields ? 0 : 2);
      expect((await read()).scheduledAt).toEqual(yields ? from : to);
    } finally {
      await db.telegramManagedPost.delete({ where: { id: local.id } });
    }
  });

  const otherMove = async (
    sourceId: string,
    checkAt: Date,
    messageIds = ['21'],
  ) => {
    const source = await read();
    return db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: source.assignedMemberId,
        title: 'Another scheduled publication',
        text: 'Integration fixture only',
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        sourceType: 'MTPROTO',
        sourceId,
        telegramRemoteStatus: 'SCHEDULED',
        telegramScheduledMessageIds: messageIds,
        scheduledAt: from,
        scheduleTargetAt: to,
        scheduleCheckAt: checkAt,
        scheduleIntentRevision: 1,
      },
    });
  };

  it('defers the other moves of the account during a flood wait, not of another account', async () => {
    const soon = new Date(Date.now() + 60_000);
    const same = await otherMove('account-fixture', soon);
    const other = await otherMove('account-other', soon);
    const afterWait = new Date(Date.now() + 2 * hour);
    const later = await otherMove('account-fixture', afterWait);
    // Back in drafts: not a pending move, not written.
    const draft = await otherMove('account-fixture', soon);
    await db.telegramManagedPost.update({
      where: { id: draft.id },
      data: { status: 'DRAFT' },
    });
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('FLOOD', {
        cause: new errors.FloodWaitError({ request: {}, capture: 1800 }),
      }),
    );
    try {
      await service().converge(workspaceId, postId);
      const [deferred, untouched, kept, drafted] = await Promise.all(
        [same.id, other.id, later.id, draft.id].map((id) =>
          db.telegramManagedPost.findUniqueOrThrow({ where: { id } }),
        ),
      );
      // To the end of the wait, whatever the server's time zone.
      expect(deferred.scheduleCheckAt!.getTime()).toBeGreaterThan(
        Date.now() + 29 * 60_000,
      );
      expect(deferred.scheduleCheckAt!.getTime()).toBeLessThanOrEqual(
        Date.now() + 30 * 60_000,
      );
      expect(untouched.scheduleCheckAt).toEqual(soon);
      expect(kept.scheduleCheckAt).toEqual(afterWait);
      expect(drafted.scheduleCheckAt).toEqual(soon);
    } finally {
      await db.telegramManagedPost.deleteMany({
        where: { id: { in: [same.id, other.id, later.id, draft.id] } },
      });
    }
  });

  it('never deadlocks two passes of one account meeting a flood wait at once', async () => {
    const other = await otherMove('account-fixture', new Date());
    queue.set('21', from.toISOString());
    const flood = () =>
      new TelegramScheduledMoveRefused('FLOOD', {
        cause: new errors.FloodWaitError({ request: {}, capture: 1800 }),
      });
    mtproto.editScheduledMessagesDate
      .mockRejectedValueOnce(flood())
      .mockRejectedValueOnce(flood());
    // Both passes hold their own write until the other has made its own.
    const waiting: Array<() => void> = [];
    const barrier = () =>
      new Promise<void>((resolve) => {
        waiting.push(resolve);
        if (waiting.length === 2) waiting.forEach((release) => release());
      });
    type Tx = Prisma.TransactionClient;
    const gate = (tx: Tx) =>
      new Proxy(tx, {
        get: (target, key) =>
          key !== 'telegramManagedPost'
            ? (Reflect.get(target, key) as unknown)
            : new Proxy(target.telegramManagedPost, {
                get: (model, method) =>
                  method !== 'updateMany'
                    ? (Reflect.get(model, method) as unknown)
                    : async (
                        args: Prisma.TelegramManagedPostUpdateManyArgs,
                      ) => {
                        const saved = await model.updateMany(args);
                        await barrier();
                        return saved;
                      },
              }),
      });
    const gated = new Proxy(db, {
      get: (target, key) =>
        key !== '$transaction'
          ? (Reflect.get(target, key) as unknown)
          : (run: (tx: Tx) => Promise<unknown>) =>
              target.$transaction((tx) => run(gate(tx))),
    });
    const passes = new TelegramManagedPostScheduleIntentService(
      gated as never,
      access as never,
      mtproto as never,
    );
    try {
      await expect(
        Promise.all([
          passes.converge(workspaceId, postId),
          passes.converge(workspaceId, other.id),
        ]),
      ).resolves.toHaveLength(2);
      // Each recorded the wait for itself.
      for (const id of [postId, other.id]) {
        const row = await db.telegramManagedPost.findUniqueOrThrow({
          where: { id },
        });
        expect(row.scheduleIntentError).toBe('FLOOD');
      }
    } finally {
      await db.telegramManagedPost.delete({ where: { id: other.id } });
    }
  });

  it('clears the intent of a moved post once it is published, with no read-back left', async () => {
    const still = await otherMove('account-other', new Date());
    try {
      await service().converge(workspaceId, postId);
      // After the last look nothing more is planned; then Telegram publishes.
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: { scheduleCheckAt: null, status: 'PUBLISHED' },
      });
      await expect(service().clearPublished()).resolves.toBe(1);
      expect(await read()).toMatchObject({
        scheduleTargetAt: null,
        scheduleCheckAt: null,
        scheduleIntentError: null,
        scheduleIntentTimes: [],
      });
      const scheduled = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: still.id },
      });
      expect(scheduled.scheduleTargetAt).toEqual(to);
    } finally {
      await db.telegramManagedPost.delete({ where: { id: still.id } });
    }
  });

  it('converges only due moves in a reconcile_due wake', async () => {
    const later = await otherMove(
      'account-other',
      new Date(Date.now() + 3_600_000),
    );
    try {
      await expect(service().convergeDue()).resolves.toBe(1);
      expect((await read()).scheduledAt).toEqual(to);
      const untouched = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: later.id },
      });
      expect(untouched.scheduledAt).toEqual(from);
    } finally {
      await db.telegramManagedPost.delete({ where: { id: later.id } });
    }
  });

  it('works off 99 moves of one account after a flood wait without the no-progress backoff', async () => {
    const task = 'telegram.managed_posts.reconcile_due';
    // All due within the flood wait.
    const soon = new Date(Date.now() + 500);
    const ids: string[] = [];
    for (let index = 0; index < 99; index += 1) {
      const message = String(1_000 + index);
      queue.set(message, from.toISOString());
      ids.push((await otherMove('account-fixture', soon, [message])).id);
    }
    // A one-second flood wait defers the whole account.
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new TelegramScheduledMoveRefused('FLOOD', {
        cause: new errors.FloodWaitError({ request: {}, capture: 1 }),
      }),
    );
    // Every Telegram read takes a second of the wake's budget.
    let elapsed = 0;
    const clock = jest
      .spyOn(performance, 'now')
      .mockImplementation(() => elapsed);
    mtproto.getScheduledHistory.mockImplementation(() => {
      elapsed += 1_000;
      return Promise.resolve([...queue].map(([id, date]) => ({ id, date })));
    });
    try {
      await service().converge(workspaceId, postId);
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      const schedule = new DueTaskSchedule(db as never);
      const pauses: number[] = [];
      for (let wake = 0; wake < 10; wake += 1) {
        elapsed = 0;
        await service().convergeDue();
        const due = await db.telegramManagedPost.count({
          where: { id: { in: ids }, scheduleCheckAt: { lte: new Date() } },
        });
        if (!due) break;
        // What the scheduler arms next for identity, delivery and deletion.
        const raw = await schedule.nextDueAt(task);
        const next = schedule.guardNoProgress(task, raw, true);
        pauses.push(next!.getTime() - Date.now());
      }
      const moved = await db.telegramManagedPost.count({
        where: { id: { in: ids }, scheduledAt: to },
      });
      expect(moved).toBe(99);
      // A few wakes of a minute, never a growing pause in between.
      expect(pauses.length).toBeLessThanOrEqual(4);
      pauses.forEach((pause) => expect(pause).toBeLessThanOrEqual(5_000));
    } finally {
      clock.mockRestore();
      await db.telegramManagedPost.deleteMany({ where: { id: { in: ids } } });
    }
  });
});
