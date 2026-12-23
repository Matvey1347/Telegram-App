import {
  OVERDUE_POST_ALERT_AFTER_MS,
  OVERDUE_POST_ALERT_RETRY_MS,
  TelegramOverduePostAlertService,
} from './telegram-overdue-post-alert.service';

const now = new Date('2026-12-12T12:00:00Z');
const late = new Date(now.getTime() - OVERDUE_POST_ALERT_AFTER_MS - 60_000);

type Row = Record<string, any>;

/** Evaluates the Prisma filter subset the service uses against plain rows. */
function matches(row: Row, where: Row, alerts: Map<string, Row>): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'AND') return (cond as Row[]).every((c) => matches(row, c, alerts));
    if (key === 'OR') return (cond as Row[]).some((c) => matches(row, c, alerts));
    if (key === 'overdueAlert') {
      const alert = alerts.get(row.id) ?? null;
      return cond === null ? alert === null : alert !== null && matches(alert, cond, alerts);
    }
    if (key === 'sendOperations') return !(row.sendOperations ?? []).some((op: Row) => op.messageIds.length);
    if (key === 'workspace') return row.linked === true;
    const value = row[key];
    if (cond === null) return value === null || value === undefined;
    if (cond instanceof Date || typeof cond !== 'object') return value === cond;
    if ('in' in cond) return cond.in.includes(value);
    if ('isEmpty' in cond) return (value.length === 0) === cond.isEmpty;
    if ('not' in cond) return cond.not === null ? value != null : value !== cond.not;
    return (
      (!('gt' in cond) || (value != null && value > cond.gt)) &&
      (!('gte' in cond) || (value != null && value >= cond.gte)) &&
      (!('lte' in cond) || (value != null && value <= cond.lte))
    );
  });
}

const post = (over: Row = {}): Row => ({
  id: 'p1',
  workspaceId: 'ws',
  title: 'Ad',
  status: 'SCHEDULED',
  scheduledAt: late,
  lastError: null,
  deliveryClaimOwner: null,
  deliveryClaimExpiresAt: null,
  telegramIdVerificationStatus: 'UNVERIFIED',
  telegramRemoteStatus: 'NONE',
  telegramMessageIds: [],
  channel: { title: 'Channel' },
  linked: true,
  ...over,
});

function setup(posts: Row[], sendResult: any = { status: 'SENT' }) {
  const alerts = new Map<string, Row>();
  const sends: string[] = [];
  const prisma = {
    telegramManagedPost: {
      findMany: jest.fn(async ({ where, take }: Row) =>
        posts
          .filter((p) => matches(p, where, alerts))
          .slice(0, take)
          .map((p) => ({
            ...p,
            telegramChannel: { title: p.channel.title },
            overdueAlert: alerts.get(p.id) ?? null,
          })),
      ),
      findFirst: jest.fn(async ({ where }: Row) =>
        posts.find((p) => matches(p, where, alerts)) ?? null,
      ),
    },
    telegramManagedPostOverdueAlert: {
      create: jest.fn(async ({ data }: Row) => {
        if (alerts.has(data.postId)) throw Object.assign(new Error('dup'), { code: 'P2002' });
        alerts.set(data.postId, { sentAt: null, ...data });
      }),
      updateMany: jest.fn(async ({ where, data }: Row) => {
        const row = alerts.get(where.postId);
        const ok =
          row &&
          Object.entries(where).every(
            ([k, v]) => k === 'postId' || (row[k] ?? null)?.valueOf?.() === (v as any)?.valueOf?.() || row[k] === v,
          );
        if (ok) Object.assign(row, data);
        return { count: ok ? 1 : 0 };
      }),
      findFirst: jest.fn(async ({ where }: Row) => {
        const rows = [...alerts.values()].filter(
          (r) =>
            !r.sentAt &&
            r.retryAt &&
            matches(posts.find((p) => p.id === r.postId)!, where.managedPost, alerts),
        );
        return rows[0] ?? null;
      }),
    },
  };
  const bot = {
    sendToWorkspace: jest.fn(async (_ws: string, text: string) => {
      sends.push(text);
      if (sendResult instanceof Error) throw sendResult;
      return sendResult;
    }),
  };
  const service = new TelegramOverduePostAlertService(
    prisma as never,
    { resolve: jest.fn().mockResolvedValue(bot) } as never,
  );
  return { service, prisma, bot, alerts, sends };
}

describe('TelegramOverduePostAlertService', () => {
  it('reports an overdue unpublished post exactly once across passes', async () => {
    const { service, bot } = setup([post()]);
    expect(await service.processOverdue(now)).toMatchObject({ sent: 1 });
    expect(await service.processOverdue(now)).toMatchObject({ sent: 0 });
    expect(bot.sendToWorkspace).toHaveBeenCalledTimes(1);
    expect(bot.sendToWorkspace.mock.calls[0][1]).toContain('Для T3 Code');
  });

  it('reports lost Telegram acknowledgement as unconfirmed and asks T3 to verify it', async () => {
    const pending = post({
      status: 'FAILED',
      telegramRemoteStatus: 'UNKNOWN',
      lastError: 'Telegram response timed out',
      sendOperations: [{ status: 'UNKNOWN', messageIds: [] }],
    });
    const { service, sends } = setup([pending]);

    expect(await service.processOverdue(now)).toMatchObject({ sent: 1 });
    expect(sends[0]).toContain('Публикация не подтверждена');
    expect(sends[0]).toContain(`Пост: ${pending.title} (${pending.id})`);
    expect(sends[0]).toContain(`Запланирован: ${late.toISOString()}`);
    expect(sends[0]).toContain('Данные проверки: TRANSPORT');
    expect(sends[0]).toContain('Для T3 Code: Проверь фактическую публикацию');
    expect(sends[0]).not.toMatch(/не вышел|Исправь публикацию/);
  });

  it('does not report published, sent, reconciled, unlinked, future or live-claimed posts', async () => {
    const { service, bot } = setup([
      post({ id: 'a', status: 'PUBLISHED' }),
      post({ id: 'b', telegramMessageIds: ['1'] }),
      post({ id: 'c', telegramRemoteStatus: 'PUBLISHED' }),
      post({ id: 'e', linked: false }),
      post({ id: 'f', scheduledAt: new Date(now.getTime() - 60_000) }),
      post({ id: 'g', sendOperations: [{ messageIds: ['9'] }] }),
      post({
        id: 'h',
        status: 'PUBLISHING',
        deliveryClaimOwner: 'x',
        deliveryClaimExpiresAt: new Date(now.getTime() + 60_000),
      }),
    ]);
    expect(await service.processOverdue(now)).toMatchObject({ checked: 0, sent: 0 });
    expect(bot.sendToWorkspace).not.toHaveBeenCalled();
  });

  it('a changing raw error text of the same class does not repeat the report', async () => {
    const posts = [post({ lastError: 'Telegram timeout after 31s' })];
    const { service, bot } = setup(posts);
    await service.processOverdue(now);
    posts[0].lastError = 'Telegram timeout after 45s';
    posts[0].status = 'FAILED';
    await service.processOverdue(now);
    expect(bot.sendToWorkspace).toHaveBeenCalledTimes(1);
  });

  it('reports again only when the cause class changes', async () => {
    const posts = [post({ lastError: 'Telegram timeout' })];
    const { service, bot } = setup(posts);
    await service.processOverdue(now);
    posts[0].lastError = 'CHAT_ADMIN_REQUIRED forbidden';
    expect(await service.processOverdue(now)).toMatchObject({ sent: 1 });
    expect(bot.sendToWorkspace).toHaveBeenCalledTimes(2);
  });

  it('wakes again to report a confirmed missing native schedule once', async () => {
    const posts = [post()];
    const { service, sends } = setup(posts);
    await service.processOverdue(now);
    expect(await service.nextDueAt(now)).toBeNull();
    Object.assign(posts[0], {
      status: 'FAILED',
      lastError: 'NATIVE_SCHEDULE_MISSING',
    });
    expect(await service.nextDueAt(now)).not.toBeNull();
    expect(await service.processOverdue(now)).toMatchObject({
      checked: 1,
      sent: 1,
    });
    expect(sends[1]).toContain('Данные проверки: NATIVE_SCHEDULE_MISSING');
    expect(await service.nextDueAt(now)).toBeNull();
  });

  it('two instances racing for one post send once', async () => {
    const one = setup([post()]);
    const two = new TelegramOverduePostAlertService(
      one.prisma as never,
      { resolve: jest.fn().mockResolvedValue(one.bot) } as never,
    );
    const [a, b] = await Promise.all([
      one.service.processOverdue(now),
      two.processOverdue(now),
    ]);
    expect(a.sent + b.sent).toBe(1);
    expect(one.bot.sendToWorkspace).toHaveBeenCalledTimes(1);
  });

  it('a failed or refused report does not throw, backs off and retries later', async () => {
    const { service, alerts, bot } = setup([post()], { status: 'NOT_CONNECTED' });
    expect(await service.processOverdue(now)).toMatchObject({ sent: 0, failed: 1 });
    expect(alerts.get('p1')!.sentAt).toBeNull();
    expect(alerts.get('p1')!.retryAt).toEqual(
      new Date(now.getTime() + OVERDUE_POST_ALERT_RETRY_MS),
    );
    // Not retried before the back-off, retried after it.
    expect(await service.processOverdue(now)).toMatchObject({ checked: 0 });
    bot.sendToWorkspace.mockResolvedValueOnce({ status: 'SENT' });
    const later = new Date(now.getTime() + OVERDUE_POST_ALERT_RETRY_MS + 1);
    expect(await service.processOverdue(later)).toMatchObject({ sent: 1 });
  });

  it('a send that throws is contained', async () => {
    const { service } = setup([post()], new Error('network'));
    await expect(service.processOverdue(now)).resolves.toMatchObject({ failed: 1 });
  });

  it('nextDueAt wakes at scheduledAt + threshold, and not at all without work', async () => {
    const { service } = setup([post({ scheduledAt: new Date(now.getTime() + 3_600_000) })]);
    expect(await service.nextDueAt(now)).toEqual(
      new Date(now.getTime() + 3_600_000 + OVERDUE_POST_ALERT_AFTER_MS),
    );
    const idle = setup([post({ status: 'PUBLISHED' })]);
    expect(await idle.service.nextDueAt(now)).toBeNull();
    const done = setup([post()]);
    await done.service.processOverdue(now);
    expect(await done.service.nextDueAt(now)).toBeNull();
  });

  it('nextDueAt is null for a post that went out after a retry row was stored', async () => {
    const posts = [post()];
    const { service, alerts } = setup(posts, { status: 'NOT_CONNECTED' });
    await service.processOverdue(now);
    expect(alerts.get('p1')!.retryAt).not.toBeNull();
    posts[0].status = 'PUBLISHED';
    posts[0].telegramMessageIds = ['7'];
    expect(await service.nextDueAt(now)).toBeNull();
  });

  // A parked (withdrawn) post keeps a claim forever and is never reported, so
  // it must not leave the lane permanently overdue.
  it('nextDueAt ignores a parked post and waits for a short live claim to end', async () => {
    const parked = setup([
      post({ deliveryClaimExpiresAt: new Date('9999-12-31T00:00:00Z') }),
    ]);
    expect(await parked.service.nextDueAt(now)).toBeNull();
    const claimEnds = new Date(now.getTime() + 60_000);
    const busy = setup([post({ deliveryClaimExpiresAt: claimEnds })]);
    expect(await busy.service.nextDueAt(now)).toEqual(claimEnds);
  });

  it('nextDueAt keeps a failed report scheduled while its post is claimed', async () => {
    const posts = [post()];
    const { service } = setup(posts, { status: 'NOT_CONNECTED' });
    await service.processOverdue(now);
    const claimEnds = new Date(now.getTime() + 20 * 60_000);
    posts[0].deliveryClaimExpiresAt = claimEnds;
    expect(await service.nextDueAt(now)).toEqual(claimEnds);
  });

  it('nextDueAt picks the claimed post reportable first, not the claim ending first', async () => {
    const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    const { service } = setup([
      post({ scheduledAt: at(60), deliveryClaimExpiresAt: at(1) }),
      post({ id: 'p2', deliveryClaimExpiresAt: at(2) }),
    ]);
    expect(await service.nextDueAt(now)).toEqual(at(2));
  });

  it('nextDueAt looks at every claimed post, however many there are', async () => {
    const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    const early = Array.from({ length: 50 }, (_, index) =>
      post({
        id: `f${index}`,
        scheduledAt: at(60),
        deliveryClaimExpiresAt: at(1),
      }),
    );
    const { service } = setup([
      ...early,
      post({ deliveryClaimExpiresAt: at(2) }),
    ]);
    expect(await service.nextDueAt(now)).toEqual(at(2));
  });
});

