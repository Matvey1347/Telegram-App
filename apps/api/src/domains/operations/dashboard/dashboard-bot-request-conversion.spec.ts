import { requestActivities } from './dashboard-request-links';
jest.mock('./dashboard-request-links', () => ({
  ...jest.requireActual<typeof import('./dashboard-request-links')>(
    './dashboard-request-links',
  ),
  requestActivities: jest.fn(),
}));
import {
  botRequestShare,
  readBotRequestConversion,
  resetBotRequestConversionCache,
  TODAY_CACHE_LIMIT,
  todayCacheSize,
} from './dashboard-bot-request-conversion';

const NOW = new Date('2026-12-18T12:00:00.000Z');
const LATER = new Date('2026-12-21T12:00:00.000Z');
const row = (kind: 'BOT' | 'OTHER', requests: number | null) => ({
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
    timezone: string;
    day: string;
    totalRequests: number;
    botRequests: number;
    computedAt: Date;
  };
  const table = new Map<string, Row>();
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    telegramInviteLinkSnapshot: {
      aggregate: jest.fn().mockResolvedValue({
        _min: {
          syncedAt: earliest
            ? new Date(
                earliest.includes('T')
                  ? `${earliest}Z`
                  : `${earliest}T10:00:00Z`,
              )
            : null,
        },
      }),
    },
    dashboardBotRequestDay: {
      findMany: jest.fn(
        ({
          where,
        }: {
          where: { timezone: string; day: { gte: string; lte: string } };
        }) =>
          Promise.resolve(
            [...table.values()].filter(
              (r) =>
                r.timezone === where.timezone &&
                r.day >= where.day.gte &&
                r.day <= where.day.lte,
            ),
          ),
      ),
      deleteMany: jest.fn(
        ({ where }: { where: { timezone: string; day: { in: string[] } } }) => {
          where.day.in.forEach((day) => table.delete(where.timezone + day));
          return Promise.resolve({});
        },
      ),
      createMany: jest.fn(({ data }: { data: Row[] }) => {
        data.forEach((r) => table.set(r.timezone + r.day, r));
        return Promise.resolve({});
      }),
    },
  };
  const activities = jest
    .mocked(requestActivities)
    .mockReset()
    .mockImplementation(
      (_db: unknown, _w: string, _links: unknown[], periods: unknown[]) =>
        Promise.resolve(periods.map((_, index) => perDay(index))),
    );
  const read = (
    from: string,
    to: string,
    now = NOW,
    end = '23:59:59.999',
    timezone = 'UTC',
  ) =>
    readBotRequestConversion(prisma as never, {
      workspaceId: 'ws',
      range: {
        from: new Date(`${from}T00:00:00Z`),
        to: new Date(`${to}T${end}Z`),
      },
      timezone,
      now,
    });
  return { prisma, activities, read };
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

  it('includes the first delayed observation once, even with settled daily totals', async () => {
    const { read, prisma } = setup((i) =>
      i === 0 ? [row('BOT', 353), row('OTHER', 133)] : [],
    );
    prisma.$queryRaw.mockResolvedValue([
      {
        opened: new Date('2026-12-02T10:00Z'),
        observed: new Date('2026-12-14T10:00Z'),
        requests: 1076,
        bot: false,
      },
      {
        opened: new Date('2026-12-05T10:00Z'),
        observed: new Date('2026-12-06T10:00Z'),
        requests: 32,
        bot: false,
      },
    ]);
    const result = await read('2026-12-01', '2026-12-18');
    expect(result).toEqual({
      total: 1594,
      bot: 353,
      conversion: 353 / 1594,
      since: null,
    });
    expect(await read('2026-12-01', '2026-12-18')).toEqual(result);
    expect((await read('2026-12-10', '2026-12-18')).total).toBe(486);
  });

  it('adds delayed bot requests to both counts but skips same-day and future balances', async () => {
    const { read, prisma } = setup(() => [row('OTHER', 2)]);
    const opened = new Date('2026-12-10T09:00Z');
    prisma.$queryRaw.mockResolvedValue([
      {
        opened,
        observed: new Date('2026-12-10T10:00Z'),
        requests: 2,
        bot: false,
      },
      {
        opened,
        observed: new Date('2026-12-11T10:00Z'),
        requests: 4,
        bot: true,
      },
      {
        opened,
        observed: new Date('2026-12-12T10:00Z'),
        requests: 9,
        bot: true,
      },
    ]);
    expect(await read('2026-12-10', '2026-12-11')).toMatchObject({
      total: 8,
      bot: 4,
      conversion: 0.5,
    });
  });

  it('does not use a settled full day for a partial comparison period', async () => {
    const { read, activities } = setup(() => [row('BOT', 1)]);
    await read('2026-12-10', '2026-12-10');
    await read('2026-12-10', '2026-12-10', NOW, '10:00:00');
    expect(activities.mock.calls[1]?.[3]).toEqual([
      {
        from: new Date('2026-12-10T00:00Z'),
        to: new Date('2026-12-10T10:00Z'),
      },
    ]);
  });

  it('1000 requests, 400 through the bot = 40%, summed over days', async () => {
    // 5 days (Dec 10-14): each 200 requests, 80 of them on the bot link.
    const { read } = setup(() => [row('BOT', 80), row('OTHER', 120)]);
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
    const { read, activities, prisma } = setup(() => [
      row('BOT', 10),
      row('OTHER', 10),
    ]);
    const first = await read('2026-12-10', '2026-12-14');
    expect(activities).toHaveBeenCalledTimes(1);
    expect(prisma.dashboardBotRequestDay.createMany).toHaveBeenCalledTimes(1);
    const second = await read('2026-12-10', '2026-12-14');
    expect(second).toEqual(first);
    expect(activities).toHaveBeenCalledTimes(1);
  });

  it('computes only the days that are missing', async () => {
    const { read, activities } = setup(() => [row('BOT', 1), row('OTHER', 1)]);
    await read('2026-12-10', '2026-12-12');
    await read('2026-12-10', '2026-12-14');
    const periods = activities.mock.calls[1][3];
    expect(periods).toHaveLength(2);
  });

  it('includes today through a short in-memory cache', async () => {
    const { read, activities } = setup(() => [row('BOT', 3), row('OTHER', 7)]);
    const first = await read('2026-12-18', '2026-12-18');
    expect(first).toMatchObject({ total: 10, bot: 3, conversion: 0.3 });
    await read('2026-12-18', '2026-12-18', new Date(NOW.getTime() + 30_000));
    expect(activities).toHaveBeenCalledTimes(1);
    await read('2026-12-18', '2026-12-18', new Date(NOW.getTime() + 61_000));
    expect(activities).toHaveBeenCalledTimes(2);
  });

  it('recomputes at midnight inside the TTL and keeps one entry per workspace', async () => {
    const { read, activities } = setup(() => [row('BOT', 3), row('OTHER', 7)]);
    const beforeMidnight = new Date('2026-12-18T23:59:40.000Z');
    await read('2026-12-18', '2026-12-18', beforeMidnight);
    await read('2026-12-19', '2026-12-19', new Date(+beforeMidnight + 30_000));
    expect(activities).toHaveBeenCalledTimes(2);
    expect(todayCacheSize()).toBe(1);
  });

  it('evicts the oldest workspace entry once the limit is exceeded', async () => {
    const { prisma, activities } = setup(() => [
      row('BOT', 3),
      row('OTHER', 7),
    ]);
    const readFor = (workspaceId: string) =>
      readBotRequestConversion(prisma as never, {
        workspaceId,
        range: {
          from: new Date('2026-12-18T00:00:00Z'),
          to: new Date('2026-12-18T23:59:59.999Z'),
        },
        timezone: 'UTC',
        now: NOW,
      });
    for (let i = 0; i < TODAY_CACHE_LIMIT + 1; i++) await readFor(`w${i}`);
    expect(todayCacheSize()).toBe(TODAY_CACHE_LIMIT);
    const calls = activities.mock.calls.length;
    await readFor(`w${TODAY_CACHE_LIMIT}`);
    expect(activities).toHaveBeenCalledTimes(calls);
    await readFor('w0');
    expect(activities).toHaveBeenCalledTimes(calls + 1);
  });

  it('reports the date the data starts when the period begins earlier', async () => {
    const { read, activities } = setup(
      () => [row('BOT', 5), row('OTHER', 5)],
      '2026-12-12',
    );
    const result = await read('2026-12-10', '2026-12-14');
    expect(result.since).toBe('2026-12-12');
    expect(activities.mock.calls[0][3]).toHaveLength(3);
  });

  it('has no data when nothing was ever observed', async () => {
    const { read, activities } = setup(() => [], '');
    expect(await read('2026-12-10', '2026-12-14')).toEqual({
      total: 0,
      bot: 0,
      conversion: null,
      since: null,
    });
    expect(activities).not.toHaveBeenCalled();
  });

  it('recomputes from the new first day when the zone changes, on a warm cache and after a restart', async () => {
    const { read, activities } = setup(
      () => [row('BOT', 1), row('OTHER', 1)],
      '2026-12-19T23:30:00',
    );
    const utc = await read('2026-12-10', '2026-12-20', LATER);
    expect(utc.since).toBe('2026-12-19');
    const calls = activities.mock.calls.length;
    const warsaw = await read(
      '2026-12-10',
      '2026-12-20',
      LATER,
      undefined,
      'Europe/Warsaw',
    );
    expect(warsaw.since).toBe('2026-12-20');
    expect(activities.mock.calls.length).toBeGreaterThan(calls);
    // restart: in-memory caches are gone, stored days stay keyed by zone
    resetBotRequestConversionCache();
    const again = await read('2026-12-10', '2026-12-20', LATER);
    expect(again.since).toBe('2026-12-19');
  });

  it('does not reuse stored days of another zone', async () => {
    const { read, activities } = setup(() => [row('BOT', 1), row('OTHER', 1)]);
    await read('2026-12-10', '2026-12-12');
    const calls = activities.mock.calls.length;
    await read('2026-12-10', '2026-12-12', NOW, undefined, 'Europe/Warsaw');
    expect(activities.mock.calls.length).toBe(calls + 1);
  });

  it('recomputes in the new zone after a restart with stored UTC totals', async () => {
    const { read, activities } = setup(
      () => [row('BOT', 1), row('OTHER', 1)],
      '2026-12-19T23:30:00',
    );
    const utc = await read('2026-12-10', '2026-12-20', LATER);
    expect(utc.since).toBe('2026-12-19');
    resetBotRequestConversionCache();
    const calls = activities.mock.calls.length;
    const warsaw = await read(
      '2026-12-10',
      '2026-12-20',
      LATER,
      undefined,
      'Europe/Warsaw',
    );
    expect(warsaw.since).toBe('2026-12-20');
    // one day fewer than UTC: stored UTC totals were not reused
    expect(warsaw.total).toBe(utc.total - 2);
    expect(activities.mock.calls.length).toBeGreaterThan(calls);
  });
});
