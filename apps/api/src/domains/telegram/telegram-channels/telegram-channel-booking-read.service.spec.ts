import {
  TelegramManagedPostOrigin,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { TelegramChannelBookingReadService } from './telegram-channel-booking-read.service';

const scheduledPost = (
  telegramChannelId: string,
  scheduledAt: string,
  overrides: Record<string, unknown> = {},
) => ({
  telegramChannelId,
  scheduledAt: new Date(scheduledAt),
  status: TelegramManagedPostStatus.SCHEDULED,
  publishedAt: null,
  origin: TelegramManagedPostOrigin.SYSTEM,
  remoteImportKey: null,
  title: 'Real post',
  text: 'Substantive post content',
  imageUrls: [],
  buttonRows: null,
  ...overrides,
});

type PostRow = ReturnType<typeof scheduledPost> & {
  adSalePlacements?: unknown[];
  mutualPromotionDelivery?: unknown;
};

type PostQuery = {
  where: {
    adSalePlacements?: { none: object };
    mutualPromotionDelivery?: { is: null };
    OR: Array<{
      status: TelegramManagedPostStatus;
      scheduledAt?: { gt: Date; lte?: Date };
    }>;
  };
};

// Applies the relation and date filters the database would apply to the rows.
const queryPosts =
  (rows: PostRow[]) =>
  ({ where }: PostQuery) =>
    Promise.resolve(
      rows.filter(
        (row) =>
          !(where.adSalePlacements && row.adSalePlacements?.length) &&
          !(where.mutualPromotionDelivery && row.mutualPromotionDelivery) &&
          where.OR.some(
            ({ status, scheduledAt }) =>
              row.status === status &&
              scheduledAt &&
              row.scheduledAt > scheduledAt.gt &&
              (!scheduledAt.lte || row.scheduledAt <= scheduledAt.lte),
          ),
      ),
    );

describe('TelegramChannelBookingReadService', () => {
  it('reports the current organic queue independently of the Autopilot cutover setting', async () => {
    const future = '2026-08-24T12:00:00Z';
    const findMany = jest.fn().mockResolvedValue([
      scheduledPost('mixed', future, { scheduleMode: 'LOCAL', botOnlySchedule: true }),
      scheduledPost('mixed', future, { telegramScheduledMessageIds: ['42'] }),
      scheduledPost('mixed', future, { sourceType: 'BOT', group: { systemKey: 'ADVERTISE' } }),
      scheduledPost('mixed', future, { sourceType: 'BOT', group: { systemKey: 'MUTUAL_PROMOTION' } }),
      scheduledPost('cutover', future, { scheduleMode: 'TELEGRAM_NATIVE' }),
      scheduledPost('legacy', future),
      scheduledPost('bot', future, { sourceType: 'BOT' }),
    ]);
    const queryRaw = jest.fn().mockResolvedValue([
      { telegramChannelId: 'mixed', mode: 'AUTOPILOT', autopilotEnabled: true, scheduleViaBot: true },
      { telegramChannelId: 'cutover', mode: 'AUTOPILOT', autopilotEnabled: true, scheduleViaBot: true },
      { telegramChannelId: 'empty', mode: 'REVIEW', autopilotEnabled: true, scheduleViaBot: null },
    ]);
    const service = new TelegramChannelBookingReadService({
      $queryRaw: queryRaw,
      workspace: { findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }) },
      telegramManagedPost: { findMany, groupBy: jest.fn().mockResolvedValue([]) },
    } as never);

    const result = await service.summariesForChannels(
      'workspace-1', ['mixed', 'cutover', 'legacy', 'bot', 'empty'],
      new Date('2026-08-23T10:00:00Z'), new Map(), { includeAiPosting: true },
    );

    expect(result.get('mixed')?.aiPosting).toEqual({
      autopilot: 'ON',
      newAutopilotPostsRequireBot: true,
      scheduledTransports: { BOT: 1, MTPROTO: 1, UNKNOWN: 0 },
    });
    expect(result.get('cutover')?.aiPosting).toMatchObject({
      newAutopilotPostsRequireBot: true,
      scheduledTransports: { BOT: 0, MTPROTO: 1, UNKNOWN: 0 },
    });
    expect(result.get('legacy')?.aiPosting).toMatchObject({
      autopilot: 'OFF',
      scheduledTransports: { BOT: 0, MTPROTO: 0, UNKNOWN: 1 },
    });
    expect(result.get('empty')?.aiPosting).toEqual({
      autopilot: 'REVIEW',
      newAutopilotPostsRequireBot: false,
      scheduledTransports: { BOT: 0, MTPROTO: 0, UNKNOWN: 0 },
    });
    expect(result.get('bot')?.aiPosting?.scheduledTransports.BOT).toBe(1);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('shows every future content transport and ignores ads and VP in ordinary groups', async () => {
    const soon = '2026-08-24T12:00:00Z';
    const rows = [
      scheduledPost('channel-1', soon, { sourceType: 'BOT', adSalePlacements: [{}] }),
      scheduledPost('channel-1', soon, { sourceType: 'BOT', mutualPromotionDelivery: {} }),
      // Further than the calendar look-ahead of the content horizon.
      scheduledPost('channel-1', '2028-01-10T12:00:00Z', { scheduleMode: 'TELEGRAM_NATIVE' }),
    ];
    const service = new TelegramChannelBookingReadService({
      $queryRaw: jest.fn().mockResolvedValue([]),
      workspace: { findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }) },
      telegramManagedPost: {
        findMany: queryPosts(rows),
        groupBy: jest.fn().mockResolvedValue([]),
      },
    } as never);

    const result = await service.summariesForChannels(
      'workspace-1', ['channel-1'],
      new Date('2026-08-23T10:00:00Z'), new Map(), { includeAiPosting: true },
    );

    expect(result.get('channel-1')).toMatchObject({
      aiPosting: { scheduledTransports: { BOT: 0, MTPROTO: 1, UNKNOWN: 0 } },
      // The horizon metrics keep their own look-ahead window.
      futureScheduledTotal: 0,
      lastScheduledAt: null,
    });
  });

  it('returns the first free calendar day instead of the furthest booking', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([
        scheduledPost('channel-1', '2026-08-24T12:00:00.000Z'),
        scheduledPost('channel-1', '2026-08-25T12:00:00.000Z'),
        scheduledPost('channel-1', '2026-09-30T12:00:00.000Z'),
      ]);
    const service = new TelegramChannelBookingReadService({
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
      },
      telegramManagedPost: {
        findMany,
        groupBy: jest
          .fn()
          .mockResolvedValue([
            { telegramChannelId: 'channel-1', _count: { _all: 7 } },
          ]),
      },
    } as never);
    const now = new Date('2026-08-23T10:00:00.000Z');

    const result = await service.summariesForChannels(
      'workspace-1',
      ['channel-1'],
      now,
      new Map([['channel-1', 302]]),
    );
    const horizon = new Date(now.getTime() + 370 * 24 * 60 * 60 * 1000);
    const recentWindowStart = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    expect(findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        telegramChannelId: { in: ['channel-1'] },
        adSalePlacements: { none: {} },
        mutualPromotionDelivery: { is: null },
        AND: [
          {
            OR: [
              { group: { is: null } },
              { group: { is: { systemKey: null } } },
              {
                group: {
                  is: {
                    systemKey: { notIn: ['ADVERTISE', 'MUTUAL_PROMOTION'] },
                  },
                },
              },
            ],
          },
        ],
        OR: [
          {
            status: TelegramManagedPostStatus.SCHEDULED,
            scheduledAt: { gt: recentWindowStart, lte: horizon },
          },
          {
            status: TelegramManagedPostStatus.PUBLISHED,
            publishedAt: { gt: recentWindowStart, lte: horizon },
          },
        ],
      },
      select: {
        telegramChannelId: true,
        status: true,
        scheduledAt: true,
        publishedAt: true,
        origin: true,
        remoteImportKey: true,
        title: true,
        text: true,
        imageUrls: true,
        mediaItems: true,
        buttonRows: true,
        group: { select: { systemKey: true } },
      },
      orderBy: [{ scheduledAt: 'asc' }, { publishedAt: 'asc' }],
    });
    expect(result.get('channel-1')).toEqual({
      futureScheduledTotal: 3,
      draftTotal: 7,
      pendingJoinRequests: 302,
      lastScheduledAt: '2026-09-30T12:00:00.000Z',
      nextAvailableDate: '2026-08-26',
      bookedThroughDate: '2026-08-25',
    });
  });

  it('separately reports an empty today when tomorrow has posts', async () => {
    const service = new TelegramChannelBookingReadService({
      workspace: { findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }) },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([scheduledPost('channel-1', '2026-09-15T12:00:00Z')]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
    } as never);
    const result = await service.summariesForChannels('workspace-1', ['channel-1'], new Date('2026-09-14T10:00:00Z'), new Map(), { lookaheadDays: 32, includeToday: true, includeDraftCounts: false });
    expect(result.get('channel-1')).toEqual(expect.objectContaining({ hasPostsToday: false, bookedThroughDate: '2026-09-15' }));
  });

  it('reports today as booked-through when tomorrow is the first free day', async () => {
    const service = new TelegramChannelBookingReadService({
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          scheduledPost('channel-1', '2026-09-14T08:00:00.000Z', {
            status: TelegramManagedPostStatus.PUBLISHED,
            scheduledAt: null,
            publishedAt: new Date('2026-09-14T08:00:00.000Z'),
          }),
        ]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
    } as never);

    await expect(
      service.summariesForChannels(
        'workspace-1',
        ['channel-1'],
        new Date('2026-09-14T10:00:00.000Z'),
      ),
    ).resolves.toEqual(
      new Map([
        [
          'channel-1',
          {
            futureScheduledTotal: 0,
            draftTotal: 0,
            pendingJoinRequests: null,
            lastScheduledAt: '2026-09-14T08:00:00.000Z',
            nextAvailableDate: '2026-09-15',
            bookedThroughDate: '2026-09-14',
          },
        ],
      ]),
    );
  });

  it('ignores an imported standalone subscription ending', async () => {
    const service = new TelegramChannelBookingReadService({
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'Europe/Warsaw' }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          scheduledPost('channel-money', '2026-09-30T17:25:00.000Z', {
            origin: TelegramManagedPostOrigin.TELEGRAM,
            remoteImportKey: 'message:4750',
            title: 'Підпишись 👉[Де гроші](https://t.me/example)',
            text: 'Підпишись 👉[Де гроші](https://t.me/example)',
          }),
        ]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
    } as never);

    const result = await service.summariesForChannels(
      'workspace-1',
      ['channel-money'],
      new Date('2026-08-23T10:00:00.000Z'),
    );

    expect(result.get('channel-money')).toEqual({
      futureScheduledTotal: 0,
      draftTotal: 0,
      pendingJoinRequests: null,
      lastScheduledAt: null,
      nextAvailableDate: '2026-08-24',
      bookedThroughDate: null,
    });
  });

  it('does not extend the content horizon with advertising or mutual-promotion posts', async () => {
    const service = new TelegramChannelBookingReadService({
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          ...['17', '18', '19', '20'].map((day) =>
            scheduledPost('channel-1', `2026-10-${day}T10:10:00.000Z`),
          ),
          ...['21', '22', '23', '24', '25'].map((day) =>
            scheduledPost('channel-1', `2026-10-${day}T10:10:00.000Z`, {
              group: { systemKey: 'MUTUAL_PROMOTION' },
            }),
          ),
          ...['26', '27', '28', '29'].map((day) =>
            scheduledPost('channel-1', `2026-10-${day}T10:10:00.000Z`, {
              group: { systemKey: 'ADVERTISE' },
            }),
          ),
        ]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
    } as never);

    await expect(
      service.summariesForChannels(
        'workspace-1',
        ['channel-1'],
        new Date('2026-10-16T10:00:00.000Z'),
      ),
    ).resolves.toEqual(
      new Map([
        [
          'channel-1',
          {
            futureScheduledTotal: 4,
            draftTotal: 0,
            pendingJoinRequests: null,
            lastScheduledAt: '2026-10-20T10:10:00.000Z',
            nextAvailableDate: '2026-10-21',
            bookedThroughDate: '2026-10-20',
          },
        ],
      ]),
    );
  });

  it('does not query the database for an empty channel list', async () => {
    const findMany = jest.fn();
    const groupBy = jest.fn();
    const findUnique = jest.fn();
    const service = new TelegramChannelBookingReadService({
      workspace: { findUnique },
      telegramManagedPost: { findMany, groupBy },
    } as never);

    await expect(
      service.summariesForChannels('workspace-1', []),
    ).resolves.toEqual(new Map());
    expect(findMany).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
    expect(groupBy).not.toHaveBeenCalled();
  });
});
