import { readCalendarVpInflow } from './telegram-publication-calendar-vp-inflow';

const observed = new Date('2026-01-01T00:00:00Z');
function prismaWith(links: unknown[], peaks: Array<[string, number]> = [], snaps: unknown[] = []) {
  const findMany = jest.fn().mockResolvedValue(links);
  const groupBy = jest.fn().mockResolvedValue(
    peaks.map(([inviteLinkId, v]) => ({ inviteLinkId, _max: { requestedCount: v } })));
  const snapFind = jest.fn().mockResolvedValue(snaps);
  return {
    prisma: { telegramInviteLink: { findMany }, telegramInviteLinkSnapshot: { groupBy, findMany: snapFind } } as never,
    findMany,
  };
}
const plan = (id: string, linkIds: string[], base: Array<[string, number, number]> = []) => ({
  id,
  targets: linkIds.map((inviteLinkId) => ({ inviteLinkId })),
  baselineTargetCounters: base.map(([inviteLinkId, joinedCount, requestedCount]) =>
    ({ inviteLinkId, joinedCount, requestedCount })),
});

describe('readCalendarVpInflow', () => {
  it('subtracts baselines and sums links in one query', async () => {
    const { prisma, findMany } = prismaWith([
      { id: 'a', joinedCount: 10, requestedCount: 7, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
      { id: 'b', joinedCount: 3, requestedCount: 2, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
    ]);
    const result = await readCalendarVpInflow(prisma, 'w', [plan('p', ['a', 'b'], [['a', 4, 5]])]);
    expect(result.get('p')).toEqual({ requests: 4, joined: 9 });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('reports nothing for unobserved counters instead of zeros', async () => {
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 0, requestedCount: 0, joinedObserved: null, requestedObserved: null, joinedObservedAt: null, requestedObservedAt: null },
    ]);
    expect((await readCalendarVpInflow(prisma, 'w', [plan('p', ['a'])])).has('p')).toBe(false);
  });

  it('skips the query when there are no tracked links', async () => {
    const { prisma, findMany } = prismaWith([]);
    expect((await readCalendarVpInflow(prisma, 'w', [plan('p', [])])).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('does not credit an active plan with an earlier campaign\'s peak on a reused link', async () => {
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 10, requestedCount: 0, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
    ], [['a', 80]]);
    expect((await readCalendarVpInflow(prisma, 'w', [plan('p', ['a'], [['a', 10, 0]])])).get('p')?.requests).toBe(0);
  });

  it('hides joined when the only snapshot predates the plan', async () => {
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 90, requestedCount: 0, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
    ], [], [{ inviteLinkId: 'a', syncedAt: new Date('2026-01-10T00:00:00Z'), joinedCount: 0, requestedCount: 0 }]);
    const result = await readCalendarVpInflow(prisma, 'w', [{ ...plan('p', ['a']), scheduledAt: new Date('2026-01-30T00:00:00Z'), trackingEndsAt: new Date('2026-02-01T00:00:00Z') }]);
    expect(result.get('p')?.joined ?? null).toBeNull();
  });

  it('uses the link snapshot at tracking end, not later campaigns on the same link', async () => {
    const end = new Date('2026-02-01T00:00:00Z');
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 90, requestedCount: 0, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
    ], [], [{ inviteLinkId: 'a', syncedAt: new Date('2026-02-01T01:00:00Z'), joinedCount: 25 }]);
    const result = await readCalendarVpInflow(prisma, 'w', [{ ...plan('p', ['a'], [['a', 5, 0]]), trackingEndsAt: end }]);
    expect(result.get('p')?.joined).toBe(20);
  });

  it('hides a metric when any target is unobserved instead of a partial total', async () => {
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 0, requestedCount: 0, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
      { id: 'b', joinedCount: 0, requestedCount: 0, joinedObserved: null, requestedObserved: null, joinedObservedAt: null, requestedObservedAt: null },
    ]);
    expect((await readCalendarVpInflow(prisma, 'w', [plan('p', ['a', 'b'])])).has('p')).toBe(false);
  });

  it('hides joined for an ended plan without a snapshot instead of using the live counter', async () => {
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 90, requestedCount: 0, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
    ]);
    const result = await readCalendarVpInflow(prisma, 'w', [{ ...plan('p', ['a']), trackingEndsAt: new Date('2026-02-01T00:00:00Z') }]);
    expect(result.get('p')?.joined ?? null).toBeNull();
  });

  it('ignores snapshots beyond the plan\'s own sampling allowance', async () => {
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 90, requestedCount: 0, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
    ], [], [{ inviteLinkId: 'a', syncedAt: new Date('2026-03-01T00:00:00Z'), joinedCount: 70 }]);
    const old = { ...plan('p', ['a']), trackingEndsAt: new Date('2026-02-01T00:00:00Z') };
    const later = { ...plan('q', ['a']), trackingEndsAt: new Date('2026-03-01T00:00:00Z') };
    const result = await readCalendarVpInflow(prisma, 'w', [old, later]);
    expect(result.get('p')?.joined ?? null).toBeNull();
    expect(result.get('q')?.joined).toBe(70);
  });

  it('bounds requests of an ended plan to its own interval', async () => {
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 90, requestedCount: 50, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
    ], [['a', 80]], [
      { inviteLinkId: 'a', syncedAt: new Date('2026-01-31T00:00:00Z'), joinedCount: 20, requestedCount: 12 },
      { inviteLinkId: 'a', syncedAt: new Date('2026-03-01T00:00:00Z'), joinedCount: 90, requestedCount: 80 },
    ]);
    const result = await readCalendarVpInflow(prisma, 'w', [{ ...plan('p', ['a']), scheduledAt: new Date('2026-01-30T00:00:00Z'), trackingEndsAt: new Date('2026-02-01T00:00:00Z') }]);
    expect(result.get('p')?.requests).toBe(12);
  });

  it('excludes request peaks from before the plan started', async () => {
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 90, requestedCount: 0, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
    ], [], [
      { inviteLinkId: 'a', syncedAt: new Date('2026-01-10T00:00:00Z'), joinedCount: 5, requestedCount: 80 },
      { inviteLinkId: 'a', syncedAt: new Date('2026-01-31T00:00:00Z'), joinedCount: 20, requestedCount: 12 },
    ]);
    const result = await readCalendarVpInflow(prisma, 'w', [{ ...plan('p', ['a']), scheduledAt: new Date('2026-01-30T00:00:00Z'), trackingEndsAt: new Date('2026-02-01T00:00:00Z') }]);
    expect(result.get('p')?.requests).toBe(12);
  });

  it('hides historical metrics when the snapshot history was truncated', async () => {
    const snaps = Array.from({ length: 5000 }, () =>
      ({ inviteLinkId: 'a', syncedAt: new Date('2026-03-01T00:00:00Z'), joinedCount: 90, requestedCount: 80 }));
    const { prisma } = prismaWith([
      { id: 'a', joinedCount: 90, requestedCount: 50, joinedObserved: true, requestedObserved: true, joinedObservedAt: observed, requestedObservedAt: observed },
    ], [], snaps);
    const result = await readCalendarVpInflow(prisma, 'w', [{ ...plan('p', ['a']), trackingEndsAt: new Date('2026-02-01T00:00:00Z') }]);
    expect(result.has('p')).toBe(false);
  });
});
