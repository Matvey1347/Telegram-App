import { TelegramBotApiError } from '../../../telegram/shared/bot/telegram-bot-api.client';
import {
  RIGHTS_PRECHECK_HORIZON_MS,
  RIGHTS_PRECHECK_RETRY_MS,
  RIGHTS_PRECHECK_TTL_MS,
  TelegramPublisherRightsPrecheckService,
} from './telegram-publisher-rights-precheck.service';

const now = new Date('2026-12-17T10:00:00Z');
const minutes = (value: number) => new Date(now.getTime() + value * 60_000);
const channel = {
  id: 'c1',
  workspaceId: 'w1',
  username: 'chan',
  telegramChatId: '123',
};
const normalize = (member: Record<string, unknown>) => ({
  role: 'ADMIN',
  permissions: { canPostMessages: Boolean(member.can_post_messages) },
});
const row = (sourceId: string, over: Record<string, unknown> = {}) => ({
  channelId: 'c1',
  sourceId,
  publishingOrder: null,
  canPostMessages: true,
  lastCheckedAt: null,
  ...over,
});

function setup(options: {
  postAt?: Date | null;
  rows: ReturnType<typeof row>[];
  members?: Record<string, Record<string, unknown> | Error>;
}) {
  const postAt = options.postAt === undefined ? minutes(20) : options.postAt;
  const prisma = {
    telegramManagedPost: {
      groupBy: jest
        .fn()
        .mockResolvedValue(
          postAt
            ? [{ telegramChannelId: 'c1', _min: { scheduledAt: postAt } }]
            : [],
        ),
      findFirst: jest.fn().mockResolvedValue({
        id: 'p1',
        workspaceId: 'w1',
        telegramChannelId: 'c1',
      }),
    },
    telegramChannelSourceAccess: {
      findMany: jest.fn().mockResolvedValue(options.rows),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    telegramChannel: { findFirst: jest.fn().mockResolvedValue(channel) },
  };
  const members = options.members ?? {};
  const botApi = {
    getMe: jest.fn().mockResolvedValue({ id: 77 }),
    getChatMember: jest.fn(async (token: string) => {
      const member = members[token] ?? { can_post_messages: true };
      if (member instanceof Error) throw member;
      return member;
    }),
  };
  const access = {
    botTokenForSource: jest.fn(
      async (_w: string, sourceId: string) => sourceId,
    ),
    botChatId: jest.fn().mockReturnValue('-100123'),
  };
  const sourceAccess = {
    normalizeBotPermissions: jest.fn(normalize),
    upsertAccess: jest.fn().mockResolvedValue({}),
  };
  const alerts = { notify: jest.fn().mockResolvedValue(undefined) };
  const service = new TelegramPublisherRightsPrecheckService(
    prisma as never,
    access as never,
    sourceAccess as never,
    botApi as never,
    alerts as never,
  );
  return { service, prisma, botApi, sourceAccess, alerts };
}

const refusal = new TelegramBotApiError(
  'Forbidden: bot was kicked',
  'BLOCKED',
  {
    explicitRejected: true,
    errorCode: 403,
  },
);

describe('publisher rights pre-check before the deadline', () => {
  it('is not due until the earliest post enters the horizon', async () => {
    const t = setup({
      postAt: new Date(now.getTime() + 3 * RIGHTS_PRECHECK_HORIZON_MS),
      rows: [row('b1')],
    });
    expect(await t.service.nextDueAt(now)).toEqual(
      new Date(now.getTime() + 2 * RIGHTS_PRECHECK_HORIZON_MS),
    );
    expect(await t.service.processUpcoming(now)).toMatchObject({ checked: 0 });
    expect(t.botApi.getChatMember).not.toHaveBeenCalled();
  });

  it('does nothing and has no due time when no post is upcoming', async () => {
    const t = setup({ postAt: null, rows: [] });
    expect(await t.service.nextDueAt(now)).toBeNull();
    expect(await t.service.processUpcoming(now)).toMatchObject({ checked: 0 });
    expect(
      t.prisma.telegramChannelSourceAccess.findMany,
    ).not.toHaveBeenCalled();
  });

  it('reuses a check younger than the TTL without calling Telegram', async () => {
    const t = setup({
      rows: [row('b1', { lastCheckedAt: minutes(-5) })],
    });
    expect(await t.service.nextDueAt(now)).toEqual(
      new Date(minutes(-5).getTime() + RIGHTS_PRECHECK_TTL_MS),
    );
    await t.service.processUpcoming(now);
    expect(t.botApi.getChatMember).not.toHaveBeenCalled();
    expect(t.alerts.notify).not.toHaveBeenCalled();
  });

  it('refreshes stale bots and stays silent when the primary keeps its rights', async () => {
    const t = setup({
      rows: [
        row('b1', { publishingOrder: 1 }),
        row('b2', { publishingOrder: 2 }),
      ],
    });
    await t.service.processUpcoming(now);
    expect(t.botApi.getMe).toHaveBeenCalledTimes(2);
    expect(t.botApi.getChatMember).toHaveBeenCalledTimes(2);
    expect(t.sourceAccess.upsertAccess).toHaveBeenCalledTimes(2);
    expect(t.alerts.notify).not.toHaveBeenCalled();
  });

  it('warns once when the primary lost the right to post but a reserve remains', async () => {
    const t = setup({
      rows: [
        row('b1', { publishingOrder: 1 }),
        row('b2', { publishingOrder: 2 }),
      ],
      members: { b1: { can_post_messages: false } },
    });
    await t.service.processUpcoming(now);
    expect(t.alerts.notify).toHaveBeenCalledTimes(1);
    expect(t.alerts.notify).toHaveBeenCalledWith(
      { id: 'p1', workspaceId: 'w1', telegramChannelId: 'c1' },
      'RIGHTS_PRIMARY_LOST',
    );
  });

  it('warns when no bot of the channel can post and records the loss', async () => {
    const t = setup({
      rows: [
        row('b1', { publishingOrder: 1 }),
        row('b2', { publishingOrder: 2 }),
      ],
      members: { b1: refusal, b2: { can_post_messages: false } },
    });
    await t.service.processUpcoming(now);
    expect(
      t.prisma.telegramChannelSourceAccess.updateMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ channelId: 'c1', sourceId: 'b1' }),
        data: expect.objectContaining({ canPostMessages: false }),
      }),
    );
    expect(t.alerts.notify).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'p1' }),
      'RIGHTS_LOST',
    );
  });

  it('leaves the status unverified on a network failure and retries later', async () => {
    const t = setup({
      rows: [row('b1', { publishingOrder: 1, canPostMessages: true })],
      members: { b1: new Error('socket hang up') },
    });
    const result = await t.service.processUpcoming(now);
    expect(result).toMatchObject({ unknown: 1, warned: 0 });
    expect(t.sourceAccess.upsertAccess).not.toHaveBeenCalled();
    expect(
      t.prisma.telegramChannelSourceAccess.updateMany,
    ).not.toHaveBeenCalled();
    expect(t.alerts.notify).not.toHaveBeenCalled();
    expect(await t.service.nextDueAt(now)).toEqual(
      new Date(now.getTime() + RIGHTS_PRECHECK_RETRY_MS),
    );
  });

  it('treats a 429 as unknown, not as lost rights', async () => {
    const flood = new TelegramBotApiError('Too Many Requests', 'TRANSIENT', {
      explicitRejected: true,
      errorCode: 429,
      retryAfterSeconds: 5,
    });
    const t = setup({
      rows: [row('b1', { publishingOrder: 1 })],
      members: { b1: flood },
    });
    await t.service.processUpcoming(now);
    expect(t.alerts.notify).not.toHaveBeenCalled();
    expect(
      t.prisma.telegramChannelSourceAccess.updateMany,
    ).not.toHaveBeenCalled();
  });

  it('never throws into the lane when the warning cannot be stored', async () => {
    const t = setup({
      rows: [row('b1', { publishingOrder: 1 })],
      members: { b1: refusal },
    });
    t.alerts.notify.mockRejectedValue(new Error('db down'));
    await expect(t.service.processUpcoming(now)).resolves.toMatchObject({
      warned: 0,
    });
  });
});
