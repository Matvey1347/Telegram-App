import { intakeSince } from './dashboard-theory.service';
import {
  DEFAULT_INTAKE_CHANNELS,
  DEFAULT_INTAKE_SINCE,
  INTAKE_SAMPLE,
  matchIntakeChannels,
  readIntakeTest,
} from './dashboard-intake-test';

const at = (h: number) => new Date(Date.UTC(2026, 11, 1, 0) + h * 3_600_000);

describe('matchIntakeChannels', () => {
  it('finds the three channels by Ukrainian, Russian and spaced spellings', () => {
    const channels = [
      { id: 'a', title: 'Приём дня 🔥' },
      { id: 'b', title: 'Женская сила' },
      { id: 'c', title: 'Фрейд зона' },
      { id: 'x', title: 'Other' },
    ];
    const { matched, missing } = matchIntakeChannels(
      channels,
      DEFAULT_INTAKE_CHANNELS,
    );
    expect(matched.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(missing).toEqual([]);
  });

  it('reports channels that cannot be found', () => {
    const { matched, missing } = matchIntakeChannels(
      [{ id: 'a', title: 'Прийом дня' }],
      DEFAULT_INTAKE_CHANNELS,
    );
    expect(matched).toHaveLength(1);
    expect(missing).toEqual(['Жіноча сила', 'Фрейдзона']);
  });
});

describe('readIntakeTest', () => {
  const members = (n: number, leftAfterH: number[] = []) =>
    Array.from({ length: n }, (_, i) => ({
      joinedAt: at(i / 100),
      leftAt: i < leftAfterH.length ? at(leftAfterH[i]) : null,
    }));
  const prisma = (admitted: Record<string, number>) =>
    ({
      telegramInviteLinkMember: {
        count: jest.fn(({ where }) =>
          Promise.resolve(where.leftAt ? 7 : admitted[where.telegramChannelId]),
        ),
        findMany: jest.fn(({ where }) =>
          Promise.resolve(
            members(admitted[where.telegramChannelId], [10, 30, 100]),
          ),
        ),
      },
      telegramPost: {
        aggregate: jest.fn(() =>
          Promise.resolve({
            _count: { _all: 2 },
            _sum: { viewsCount: 1000, reactionsCount: 40 },
          }),
        ),
      },
    }) as never;
  const channels = [
    { id: 'a', title: 'Прийом дня' },
    { id: 'b', title: 'Жіноча сила' },
    { id: 'c', title: 'Фрейдзона' },
  ];

  it('starts the test when every channel reached the sample and counts windows from it', async () => {
    const result = await readIntakeTest(
      prisma({ a: 100, b: 200, c: 100 }),
      'w',
      channels,
      DEFAULT_INTAKE_CHANNELS,
      at(24 * 20),
    );
    expect(result.sample).toBe(100);
    expect(result.startedAt).toBe(at(0).toISOString());
    const first = result.channels[0];
    expect(first.reachedAt).toBe(at(0.99).toISOString());
    expect(first.day1).toMatchObject({
      complete: true,
      views: 1000,
      reactions: 40,
      left: 1,
    });
    expect(first.week).toMatchObject({ complete: true, left: 3 });
  });

  it('reports 24/48/72 h windows with cohort left, channel-wide left and remaining', async () => {
    const db = prisma({ a: 100, b: 100, c: 100 });
    const result = await readIntakeTest(
      db,
      'w',
      channels,
      DEFAULT_INTAKE_CHANNELS,
      at(24 * 20),
    );
    const first = result.channels[0];
    expect(first.day2).toMatchObject({
      complete: true,
      left: 2,
      remaining: 98,
    });
    expect(first.day3).toMatchObject({
      complete: true,
      left: 2,
      remaining: 98,
    });
    // cohort left (own admissions) stays separate from channel-wide left
    expect(first.day1).toMatchObject({ left: 1, remaining: 99, totalLeft: 7 });
    const wide = (
      db as never as { telegramInviteLinkMember: { count: jest.Mock } }
    ).telegramInviteLinkMember.count.mock.calls
      .map((c) => c[0].where)
      .find((w) => w.leftAt);
    expect(wide).toMatchObject({ workspaceId: 'w', telegramChannelId: 'a' });
    expect(wide.inviteLink).toBeUndefined();
  });

  it('counts only admissions after the base date and treats NULL links as admissions', async () => {
    const db = prisma({ a: 100, b: 100, c: 100 }) as never as {
      telegramInviteLinkMember: { count: jest.Mock };
    };
    await readIntakeTest(
      db as never,
      'w',
      channels,
      DEFAULT_INTAKE_CHANNELS,
      at(24 * 20),
    );
    expect(db.telegramInviteLinkMember.count.mock.calls[0][0].where).toEqual({
      workspaceId: 'w',
      telegramChannelId: 'a',
      joinedAt: { gte: DEFAULT_INTAKE_SINCE },
      OR: [
        { inviteLinkId: null, joinSource: { in: ['request', 'link'] } },
        { inviteLink: { OR: [{ createsJoinRequest: true }, { createsJoinRequest: null }] } },
      ],
    });
    const custom = new Date('2026-12-20T00:00:00Z');
    await readIntakeTest(
      db as never,
      'w',
      channels,
      DEFAULT_INTAKE_CHANNELS,
      at(24 * 20),
      custom,
    );
    expect(
      db.telegramInviteLinkMember.count.mock.calls
        .map((c: [{ where: { joinedAt?: unknown } }]) => c[0].where)
        .filter((w: { joinedAt?: unknown }) => w.joinedAt)
        .at(-1)?.joinedAt,
    ).toEqual({ gte: custom });
  });

  it('counts an unlinked admission and its departure in the cohort', async () => {
    const admission = { joinedAt: at(1), leftAt: at(2) };
    type Where = { OR?: Array<{ inviteLinkId?: null }>; leftAt?: unknown };
    const includesUnlinked = (where: Where) =>
      where.OR?.some((condition) => condition.inviteLinkId === null);
    const db = {
      telegramInviteLinkMember: {
        count: jest.fn(({ where }: { where: Where }) =>
          Promise.resolve(where.leftAt ? 1 : includesUnlinked(where) ? 1 : 0),
        ),
        findMany: jest.fn(({ where }: { where: Where }) =>
          Promise.resolve(includesUnlinked(where) ? [admission] : []),
        ),
      },
      telegramPost: {
        aggregate: jest.fn().mockResolvedValue({
          _count: { _all: 0 },
          _sum: { viewsCount: 0, reactionsCount: 0 },
        }),
      },
    };
    const result = await readIntakeTest(
      db as never, 'w', [channels[0]], [['Прийом дня']], at(30),
    );
    expect(result.channels[0].admitted).toBe(1);
    expect(result.channels[0].day1).toMatchObject({ accepted: 1, left: 1, remaining: 0 });
  });

  it('counts windows from the first admission for 99 accepted, without a full sample', async () => {
    const result = await readIntakeTest(
      prisma({ a: 99, b: 99, c: 99 }),
      'w',
      channels,
      DEFAULT_INTAKE_CHANNELS,
      at(24 * 20),
    );
    expect(result.startedAt).toBe(at(0).toISOString());
    expect(result.channels[0]).toMatchObject({
      admitted: 99,
      reachedAt: null,
      firstAt: at(0).toISOString(),
      day1: { accepted: 99, remaining: 98, left: 1 },
    });
  });

  it('counts every accepted member, also those after the hundredth', async () => {
    const result = await readIntakeTest(
      prisma({ a: 148, b: 148, c: 148 }),
      'w',
      channels,
      DEFAULT_INTAKE_CHANNELS,
      at(24 * 20),
    );
    expect(result.channels[0]).toMatchObject({
      admitted: 148,
      // members leave at 10 h, 30 h and 100 h
      day3: { accepted: 148, left: 2, remaining: 146 },
      week: { accepted: 148, left: 3, remaining: 145 },
    });
    expect(result.channels[0].reachedAt).not.toBeNull();
  });

  it('counts those who left after the hundredth', async () => {
    const db = {
      telegramInviteLinkMember: {
        count: jest.fn(() => Promise.resolve(0)),
        findMany: jest.fn(() =>
          Promise.resolve(
            Array.from({ length: 148 }, (_, i) => ({
              joinedAt: at(i / 100),
              leftAt: i === 120 || i === 147 ? at(10) : null,
            })),
          ),
        ),
      },
      telegramPost: {
        aggregate: jest.fn(() =>
          Promise.resolve({
            _count: { _all: 0 },
            _sum: { viewsCount: null, reactionsCount: null },
          }),
        ),
      },
    } as never;
    const r = await readIntakeTest(
      db,
      'w',
      [{ id: 'a', title: 'Прийом дня' }],
      [DEFAULT_INTAKE_CHANNELS[0]],
      at(24 * 20),
    );
    expect(r.channels[0].day1).toMatchObject({
      accepted: 148,
      left: 2,
      remaining: 146,
    });
  });

  it('has no start and no windows for a channel without admissions', async () => {
    const result = await readIntakeTest(
      prisma({ a: 100, b: 0, c: 100 }),
      'w',
      channels,
      DEFAULT_INTAKE_CHANNELS,
      at(24 * 20),
    );
    expect(result.startedAt).toBeNull();
    expect(result.channels[1]).toMatchObject({
      admitted: 0,
      firstAt: null,
      day1: null,
      week: null,
    });
  });

  it('marks a window still running as incomplete', async () => {
    const result = await readIntakeTest(
      prisma({ a: 100, b: 100, c: 100 }),
      'w',
      channels,
      DEFAULT_INTAKE_CHANNELS,
      at(20),
    );
    expect(result.channels[0].day1?.complete).toBe(false);
    expect(result.channels[0].week?.complete).toBe(false);
  });
});

describe('window boundaries', () => {
  it('counts only members admitted by the window end', async () => {
    const db = {
      telegramInviteLinkMember: {
        count: jest.fn(() => Promise.resolve(0)),
        findMany: jest.fn(() =>
          Promise.resolve([
            { joinedAt: at(0), leftAt: null },
            { joinedAt: at(30), leftAt: at(40) },
          ]),
        ),
      },
      telegramPost: {
        aggregate: jest.fn(() =>
          Promise.resolve({
            _count: { _all: 0 },
            _sum: { viewsCount: null, reactionsCount: null },
          }),
        ),
      },
    } as never;
    const r = await readIntakeTest(
      db,
      'w',
      [{ id: 'a', title: 'Прийом дня' }],
      [DEFAULT_INTAKE_CHANNELS[0]],
      at(24 * 20),
    );
    const c = r.channels[0];
    expect(c.day1).toMatchObject({ accepted: 1, left: 0, remaining: 1 });
    expect(c.day2).toMatchObject({ accepted: 2, left: 1, remaining: 1 });
    expect(c.day3).toMatchObject({ accepted: 2, left: 1, remaining: 1 });
  });
});

describe('explicit intake start', () => {
  it('prefers the query over the environment and ignores invalid values', () => {
    const prev = process.env.INTAKE_TEST_SINCE;
    process.env.INTAKE_TEST_SINCE = '2026-12-27T10:00:00Z';
    try {
      expect(intakeSince('2026-12-28T00:00:00Z')?.toISOString()).toBe(
        '2026-12-28T00:00:00.000Z',
      );
      expect(intakeSince('nope')?.toISOString()).toBe(
        '2026-12-27T10:00:00.000Z',
      );
      delete process.env.INTAKE_TEST_SINCE;
      expect(intakeSince()).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.INTAKE_TEST_SINCE;
      else process.env.INTAKE_TEST_SINCE = prev;
    }
  });

  it('uses the confirmed 2026-12-26T16:29Z start by default and an explicit one when given', async () => {
    const db = {
      telegramInviteLinkMember: {
        count: jest.fn(() => Promise.resolve(0)),
        findMany: jest.fn(() => Promise.resolve([])),
      },
      telegramPost: { aggregate: jest.fn() },
    } as never;
    const unset = await readIntakeTest(
      db,
      'w',
      [],
      DEFAULT_INTAKE_CHANNELS,
      new Date(),
    );
    expect(unset.since).toBe('2026-12-26T16:29:00.000Z');
    const set = await readIntakeTest(
      db,
      'w',
      [],
      DEFAULT_INTAKE_CHANNELS,
      new Date(),
      new Date('2026-12-27T10:00:00Z'),
    );
    expect(set.since).toBe('2026-12-27T10:00:00.000Z');
  });

  it('marks a channel incomplete by its data, not its name', async () => {
    const db = (n: number) =>
      ({
        telegramInviteLinkMember: {
          count: jest.fn(() => Promise.resolve(n)),
          findMany: jest.fn(() =>
            Promise.resolve(
              Array.from({ length: n }, () => ({
                joinedAt: at(0),
                leftAt: null,
              })),
            ),
          ),
        },
        telegramPost: {
          aggregate: jest.fn(() =>
            Promise.resolve({
              _count: { _all: 0 },
              _sum: { viewsCount: null, reactionsCount: null },
            }),
          ),
        },
      }) as never;
    const flags = async (n: number) =>
      (
        await readIntakeTest(
          db(n),
          'w',
          [{ id: 'a', title: 'Прийом дня' }],
          [DEFAULT_INTAKE_CHANNELS[0]],
          at(48),
        )
      ).channels[0].dataComplete;
    expect(await flags(1)).toBe(false);
    expect(await flags(49)).toBe(false);
    expect(await flags(50)).toBe(true);
    expect(await flags(99)).toBe(true);
  });
});
