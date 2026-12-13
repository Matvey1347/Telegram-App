import { readCalendarVpInflow } from './telegram-publication-calendar-vp-inflow';

const observed = new Date('2026-01-01T00:00:00Z');
function prismaWith(links: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(links);
  return { prisma: { telegramInviteLink: { findMany } } as never, findMany };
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
});
