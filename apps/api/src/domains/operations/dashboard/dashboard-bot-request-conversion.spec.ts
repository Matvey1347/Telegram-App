import {
  botRequestShare,
  readBotRequestConversion,
  resetBotRequestConversionCache,
} from './dashboard-bot-request-conversion';

const NOW = new Date('2026-12-18T12:00:00.000Z');
const row = (kind: string, requests: number | null) => ({
  kind,
  activity: { requests },
});

/** In-memory stand-in for the aggregate table, the snapshots and the traffic reader. */
function setup(
  perDay: (index: number) => ReturnType<typeof row>[],
  earliest = '2026-12-01',
) {
  type Row = {
    workspaceId: string;
    day: string;
    totalRequests: number;
    botRequests: number;
    computedAt: Date;
  };
  const table = new Map<string, Row>();
  const prisma = {
    telegramInviteLinkSnapshot: {
      aggregate: jest.fn().mockResolvedValue({
        _min: {
          syncedAt: earliest ? new Date(`${earliest}T10:00:00Z`) : null,
        },
      }),
    },
    dashboardBotRequestDay: {
      findMany: jest.fn(
        ({ where }: { where: { day: { gte: string; lte: string } } }) =>
          Promise.resolve(
            [...table.values()].filter(
              (r) => r.day >= where.day.gte && r.day <= where.day.lte,
            ),
          ),
      ),
      deleteMany: jest.fn(({ where }: { where: { day: { in: string[] } } }) => {
        where.day.in.forEach((day) => table.delete(day));
        return Promise.resolve({});
      }),
      createMany: jest.fn(({ data }: { data: Row[] }) => {
        data.forEach((r) => table.set(r.day, r));
        return Promise.resolve({});
      }),
    },
  };
  const traffic = {
    periodLinkActivities: jest.fn(
      (_w: string, _c: string[], periods: unknown[]) =>
        Promise.resolve(periods.map((_, index) => perDay(index))),
    ),
  };
  const read = (from: string, to: string, now = NOW) =>
    readBotRequestConversion(
      { prisma: prisma as never, traffic: traffic as never },
      {
        workspaceId: 'ws',
        channelIds: ['ch'],
        range: {
          from: new Date(`${from}T00:00:00Z`),
          to: new Date(`${to}T23:59:59.999Z`),
        },
        timezone: 'UTC',
        now,
      },
    );
  return { prisma, traffic, read };
}

describe('botRequestShare', () => {
  it('is bot / all requests and never divides by zero', () => {
    expect(botRequestShare(1000, 400)).toBe(0.4);
    expect(botRequestShare(0, 0)).toBeNull();
    expect(botRequestShare(50, 0)).toBe(0);
  });
});

describe('readBotRequestConversion', () => {
  beforeEach(() => resetBotRequestConversionCache());

  it('1000 requests, 400 through the bot = 40%, summed over days', async () => {
    // 5 days (Dec 10-14): each 200 requests, 80 of them on the bot link.
    const { read } = setup(() => [row('BOT', 80), row('AD_CAMPAIGNS', 120)]);
    expect(await read('2026-12-10', '2026-12-14')).toEqual({
      total: 1000,
      bot: 400,
      conversion: 0.4,
      since: null,
    });
  });

  it('0 requests means no data, not a division by zero', async () => {
    const { read } = setup(() => [row('BOT', 0), row('OTHER', null)]);
    expect(await read('2026-12-10', '2026-12-14')).toEqual({
      total: 0,
      bot: 0,
      conversion: null,
      since: null,
    });
  });

  it('serves a repeated request from the stored days without touching the traffic data', async () => {
    const { read, traffic, prisma } = setup(() => [
      row('BOT', 10),
      row('OTHER', 10),
    ]);
    const first = await read('2026-12-10', '2026-12-14');
    expect(traffic.periodLinkActivities).toHaveBeenCalledTimes(1);
    expect(prisma.dashboardBotRequestDay.createMany).toHaveBeenCalledTimes(1);
    const second = await read('2026-12-10', '2026-12-14');
    expect(second).toEqual(first);
    expect(traffic.periodLinkActivities).toHaveBeenCalledTimes(1);
  });

  it('computes only the days that are missing', async () => {
    const { read, traffic } = setup(() => [row('BOT', 1), row('OTHER', 1)]);
    await read('2026-12-10', '2026-12-12');
    await read('2026-12-10', '2026-12-14');
    const periods = traffic.periodLinkActivities.mock.calls[1][2];
    expect(periods).toHaveLength(2);
  });

  it('includes today through a short in-memory cache', async () => {
    const { read, traffic } = setup(() => [row('BOT', 3), row('OTHER', 7)]);
    const first = await read('2026-12-18', '2026-12-18');
    expect(first).toMatchObject({ total: 10, bot: 3, conversion: 0.3 });
    await read('2026-12-18', '2026-12-18', new Date(NOW.getTime() + 30_000));
    expect(traffic.periodLinkActivities).toHaveBeenCalledTimes(1);
    await read('2026-12-18', '2026-12-18', new Date(NOW.getTime() + 61_000));
    expect(traffic.periodLinkActivities).toHaveBeenCalledTimes(2);
  });

  it('reports the date the data starts when the period begins earlier', async () => {
    const { read, traffic } = setup(
      () => [row('BOT', 5), row('OTHER', 5)],
      '2026-12-12',
    );
    const result = await read('2026-12-10', '2026-12-14');
    expect(result.since).toBe('2026-12-12');
    expect(traffic.periodLinkActivities.mock.calls[0][2]).toHaveLength(3);
  });

  it('has no data when nothing was ever observed', async () => {
    const { read, traffic } = setup(() => [], '');
    expect(await read('2026-12-10', '2026-12-14')).toEqual({
      total: 0,
      bot: 0,
      conversion: null,
      since: null,
    });
    expect(traffic.periodLinkActivities).not.toHaveBeenCalled();
  });
});
