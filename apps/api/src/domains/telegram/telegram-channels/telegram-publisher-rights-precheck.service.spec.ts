import { Scope } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  TelegramBotApiClient,
  TelegramBotApiError,
} from '../../../telegram/shared/bot/telegram-bot-api.client';
import { TelegramSourceAccessService } from '../../../telegram/shared/imports/telegram-source-access.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramManagedPostDeliveryAlertsService } from './telegram-managed-post-delivery-alerts.service';
import { TelegramPublisherRightsPrecheckState } from './telegram-publisher-rights-precheck.state';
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
  posts?: { id: string; at: Date }[];
  rows: ReturnType<typeof row>[];
  members?: Record<string, Record<string, unknown> | Error>;
  chatId?: string | null;
}) {
  const posts = options.posts ?? [{ id: 'p1', at: minutes(20) }];
  const prisma = {
    telegramManagedPost: {
      findMany: jest.fn(async ({ where }: { where: any }) =>
        posts
          .filter(
            (post) =>
              post.at > where.scheduledAt.gt &&
              post.at <= where.scheduledAt.lte,
          )
          .map((post) => ({
            id: post.id,
            workspaceId: 'w1',
            telegramChannelId: 'c1',
            scheduledAt: post.at,
          })),
      ),
      findFirst: jest.fn(async ({ where }: { where: any }) => {
        const next = posts.find((post) => post.at > where.scheduledAt.gt);
        return next ? { scheduledAt: next.at } : null;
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
    botChatId: jest
      .fn()
      .mockReturnValue(
        options.chatId === undefined ? '-100123' : options.chatId,
      ),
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
    new TelegramPublisherRightsPrecheckState(),
  );
  return { service, prisma, botApi, access, sourceAccess, alerts };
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
  const primaryLost = [
    row('b1', {
      publishingOrder: 1,
      canPostMessages: false,
      lastCheckedAt: minutes(-5),
    }),
    row('b2', { publishingOrder: 2, lastCheckedAt: minutes(-5) }),
  ];

  it('is not due until the earliest post enters the horizon', async () => {
    const t = setup({
      posts: [
        {
          id: 'p1',
          at: new Date(now.getTime() + 3 * RIGHTS_PRECHECK_HORIZON_MS),
        },
      ],
      rows: [row('b1')],
    });
    expect(await t.service.nextDueAt(now)).toEqual(
      new Date(now.getTime() + 2 * RIGHTS_PRECHECK_HORIZON_MS),
    );
    expect(await t.service.processUpcoming(now)).toMatchObject({ checked: 0 });
    expect(t.botApi.getChatMember).not.toHaveBeenCalled();
  });

  it('does nothing and has no due time when no post is upcoming', async () => {
    const t = setup({ posts: [], rows: [] });
    expect(await t.service.nextDueAt(now)).toBeNull();
    expect(await t.service.processUpcoming(now)).toMatchObject({ checked: 0 });
    expect(
      t.prisma.telegramChannelSourceAccess.findMany,
    ).not.toHaveBeenCalled();
  });

  it('warns at once from a fresh check, without waiting for the TTL or calling Telegram', async () => {
    const t = setup({ rows: primaryLost });
    await t.service.processUpcoming(now);
    expect(t.botApi.getChatMember).not.toHaveBeenCalled();
    expect(t.alerts.notify).toHaveBeenCalledWith(
      { id: 'p1', workspaceId: 'w1', telegramChannelId: 'c1' },
      'RIGHTS_PRIMARY_LOST',
    );
    // Evaluated: the next look is when the check goes stale, not hot.
    expect(await t.service.nextDueAt(now)).toEqual(
      new Date(minutes(-5).getTime() + RIGHTS_PRECHECK_TTL_MS),
    );
  });

  it('warns about every post inside the horizon, one alert per post', async () => {
    const t = setup({
      rows: primaryLost,
      posts: [
        { id: 'p1', at: minutes(10) },
        { id: 'p2', at: minutes(30) },
      ],
    });
    await t.service.processUpcoming(now);
    expect(t.alerts.notify.mock.calls.map(([post]) => post.id)).toEqual([
      'p1',
      'p2',
    ]);
  });

  it('evaluates a post that enters the horizon after the last pass, even with fresh rights', async () => {
    const rows = [row('b1', { lastCheckedAt: minutes(-1) })];
    const t = setup({
      rows,
      posts: [
        { id: 'p1', at: minutes(10) },
        { id: 'p2', at: minutes(100) },
      ],
    });
    await t.service.processUpcoming(now);
    const later = minutes(45);
    // p2 enters the horizon at +40 min, although the rights are still fresh.
    expect(await t.service.nextDueAt(minutes(15))).toEqual(minutes(40));
    const due = await t.service.processUpcoming(later);
    expect(due.checked).toBe(1);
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

  it('warns when the primary lost the right to post but a reserve remains', async () => {
    const t = setup({
      rows: [
        row('b1', { publishingOrder: 1 }),
        row('b2', { publishingOrder: 2 }),
      ],
      members: { b1: { can_post_messages: false } },
    });
    await t.service.processUpcoming(now);
    expect(t.alerts.notify).toHaveBeenCalledTimes(1);
    expect(t.alerts.notify.mock.calls[0][1]).toBe('RIGHTS_PRIMARY_LOST');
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

  it('leaves the status unverified on a network failure and retries soon', async () => {
    const t = setup({
      rows: [row('b1', { publishingOrder: 1 })],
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

  it('retries a warning that could not be stored soon, not after the TTL, and never throws', async () => {
    const t = setup({ rows: primaryLost });
    t.alerts.notify.mockRejectedValue(new Error('db down'));
    await expect(t.service.processUpcoming(now)).resolves.toMatchObject({
      warned: 0,
    });
    expect(await t.service.nextDueAt(now)).toEqual(
      new Date(now.getTime() + RIGHTS_PRECHECK_RETRY_MS),
    );
  });

  it('warns about a post created or moved into an already evaluated window', async () => {
    const rows = [
      row('b1', {
        publishingOrder: 1,
        canPostMessages: false,
        lastCheckedAt: minutes(-1),
      }),
      row('b2', { publishingOrder: 2, lastCheckedAt: minutes(-1) }),
    ];
    const t = setup({ rows, posts: [{ id: 'p1', at: minutes(30) }] });
    await t.service.processUpcoming(now);
    expect(t.alerts.notify).toHaveBeenCalledTimes(1);
    // p1 is moved and p2 is created, both inside the window just evaluated.
    t.prisma.telegramManagedPost.findMany.mockResolvedValue([
      {
        id: 'p1',
        workspaceId: 'w1',
        telegramChannelId: 'c1',
        scheduledAt: minutes(40),
      },
      {
        id: 'p2',
        workspaceId: 'w1',
        telegramChannelId: 'c1',
        scheduledAt: minutes(35),
      },
    ]);
    t.prisma.telegramManagedPost.findFirst.mockResolvedValue(null);
    const later = minutes(5);
    expect((await t.service.nextDueAt(later))!.getTime()).toBeLessThanOrEqual(
      later.getTime(),
    );
    await t.service.processUpcoming(later);
    expect(t.alerts.notify.mock.calls.map(([post]) => post.id)).toEqual([
      'p1',
      'p1',
      'p2',
    ]);
    expect(t.botApi.getChatMember).not.toHaveBeenCalled();
  });

  it('carries on with the posts left over by the per-pass warning cap', async () => {
    const rows = [
      row('b1', {
        publishingOrder: 1,
        canPostMessages: false,
        lastCheckedAt: minutes(-1),
      }),
      row('b2', { publishingOrder: 2, lastCheckedAt: minutes(-1) }),
    ];
    const posts = Array.from({ length: 25 }, (_, index) => ({
      id: `p${index}`,
      at: minutes(10 + index),
    }));
    const t = setup({ rows, posts });
    await t.service.processUpcoming(now);
    expect(t.alerts.notify).toHaveBeenCalledTimes(20);
    expect(await t.service.nextDueAt(now)).toEqual(now);
    await t.service.processUpcoming(now);
    expect(t.alerts.notify).toHaveBeenCalledTimes(25);
    expect(
      new Set(t.alerts.notify.mock.calls.map(([post]) => post.id)).size,
    ).toBe(25);
  });

  it('does not wake the lane in a loop when the channel has no chat id', async () => {
    const t = setup({ rows: [row('b1')], chatId: null });
    await t.service.processUpcoming(now);
    expect(t.botApi.getChatMember).not.toHaveBeenCalled();
    expect(await t.service.nextDueAt(now)).toEqual(
      new Date(now.getTime() + RIGHTS_PRECHECK_TTL_MS),
    );
  });

  it('asks to run now for a new post, not at a fixed instant already recorded as run', async () => {
    const t = setup({ rows: [row('b1', { lastCheckedAt: minutes(-5) })] });
    expect(await t.service.nextDueAt(now)).toEqual(now);
    await t.service.processUpcoming(now);
    expect(await t.service.nextDueAt(now)).toEqual(
      minutes(-5 + RIGHTS_PRECHECK_TTL_MS / 60_000),
    );
  });

  // The channel access service is request scoped through WorkspaceService, so
  // the scheduler gets a new pre-check instance on every resolve.
  it('remembers evaluated posts across the instances the scheduler resolves', async () => {
    const t = setup({ rows: [row('b1', { lastCheckedAt: minutes(-5) })] });
    const module = await Test.createTestingModule({
      providers: [
        TelegramPublisherRightsPrecheckService,
        TelegramPublisherRightsPrecheckState,
        { provide: PrismaService, useValue: t.prisma },
        {
          provide: TelegramChannelAccessService,
          scope: Scope.REQUEST,
          useFactory: () => t.access,
        },
        { provide: TelegramSourceAccessService, useValue: t.sourceAccess },
        { provide: TelegramBotApiClient, useValue: t.botApi },
        {
          provide: TelegramManagedPostDeliveryAlertsService,
          useValue: t.alerts,
        },
      ],
    }).compile();
    const resolve = () =>
      module.resolve(TelegramPublisherRightsPrecheckService);
    const first = await resolve();
    await first.processUpcoming(now);
    const second = await resolve();
    expect(second).not.toBe(first);
    expect(await second.nextDueAt(now)).toEqual(
      minutes(-5 + RIGHTS_PRECHECK_TTL_MS / 60_000),
    );
    await module.close();
  });
});
