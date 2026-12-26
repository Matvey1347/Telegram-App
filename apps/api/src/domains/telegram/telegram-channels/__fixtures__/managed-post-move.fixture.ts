import { TelegramManagedPostMoveRequestService } from '../telegram-managed-post-move-request.service';
import { TelegramManagedPostScheduleIntentService } from '../telegram-managed-post-schedule-intent.service';

/** In-memory managed post, Telegram queue and Prisma filters for move specs. */
export type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

/** Evaluates the Prisma filters the service uses against one in-memory row. */
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR')
      return (condition as Where[]).some((item) => matches(row, item));
    if (key === 'AND')
      return (condition as Where[]).every((item) => matches(row, item));
    if (key === 'sendOperations') return !row.uncertainSend;
    if (key === 'mutualPromotionDelivery') return !row.folderDelivery;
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
    if (condition instanceof Date)
      return value !== null && +value === +condition;
    if (typeof condition !== 'object') return value === condition;
    return Object.entries(condition).every(([op, arg]) => {
      if (op === 'gt') return value !== null && value > (arg as never);
      if (op === 'lte') return value !== null && value <= (arg as never);
      if (op === 'in') return (arg as unknown[]).includes(value);
      if (op === 'notIn') return !(arg as unknown[]).includes(value);
      if (op === 'not' && arg === null) return value !== null;
      throw new Error(`Unsupported filter ${op}`);
    });
  });
}

export const minute = 60_000;
export const now = new Date('2026-12-10T12:00:00.000Z');
export const at = (offset: number) => new Date(now.getTime() + offset);
export const iso = (value: Date) => value.toISOString();

export function setup(overrides: Row = {}) {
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
  // Account-wide deferrals of other moves: the statement's parameters.
  const deferrals: unknown[][] = [];
  // Null once the row is deleted.
  const stored = { exists: true };
  // Whether the same MTProto account has a publication of its own soon.
  const account = { sending: false };
  const tx = {
    // The other moves of the account: recorded, there are none here.
    $executeRaw: jest.fn((sql: { values: unknown[] }) => {
      deferrals.push(sql.values);
      return Promise.resolve(0);
    }),
    telegramManagedPost: {
      // The due moves of a reconcile_due wake.
      findMany: jest.fn(({ where }: { where: Where }) =>
        Promise.resolve(
          where.text
            ? []
            : stored.exists && matches(post, where)
              ? [{ id: post.id, workspaceId: post.workspaceId }]
              : [],
        ),
      ),
      // The account-priority query, or the post itself.
      findFirst: jest.fn((args?: { where?: { sourceType?: string } }) =>
        Promise.resolve(
          args?.where?.sourceType
            ? account.sending
              ? { id: 'post-local' }
              : null
            : stored.exists
              ? { ...post }
              : null,
        ),
      ),
      updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) => {
        if (!matches(post, where)) return Promise.resolve({ count: 0 });
        const { scheduleIntentRevision: revision, ...rest } = data;
        Object.assign(post, rest);
        if (revision !== undefined)
          post.scheduleIntentRevision =
            typeof revision === 'object'
              ? (post.scheduleIntentRevision as number) +
                (revision as { increment: number }).increment
              : revision;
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
    getScheduledMessagesByIds: jest.fn(
      ({ messageIds }: { messageIds: string[] }) =>
        Promise.resolve(
          messageIds.flatMap((id) =>
            queue.has(id) ? [{ id, date: queue.get(id)! }] : [],
          ),
        ),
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
  const requests = new TelegramManagedPostMoveRequestService(
    prisma as never,
    service,
  );
  const request = (target: Date = to, current: Date = from) =>
    requests.request({
      workspaceId: 'workspace-1',
      postId: 'post-1',
      from: current,
      to: target,
    });
  return {
    service,
    post,
    queue,
    prisma,
    mtproto,
    recovery,
    stored,
    account,
    deferrals,
    access,
    converge,
    request,
    from,
    to,
  };
}
