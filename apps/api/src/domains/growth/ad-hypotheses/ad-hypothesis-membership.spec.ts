import { withMembershipObservations } from './ad-hypothesis-membership';

describe('hypothesis membership observations', () => {
  const statsForLinks = jest.fn();
  const groupBy = jest.fn();
  const prisma = { telegramInviteLinkSnapshot: { groupBy } } as never;
  const observe = (campaigns: any[]) =>
    withMembershipObservations(
      prisma,
      { statsForLinks } as never,
      'workspace',
      campaigns,
    );
  const link = (
    id: string,
    joinedCount: number,
    memberLimit: number | null = null,
  ) => ({ id, joinedCount, memberLimit });
  const peak = (
    inviteLinkId: string,
    joinedCount: number | null,
    points = 5,
  ) => ({
    inviteLinkId,
    _max: { joinedCount },
    _count: { joinedCount: points },
  });

  beforeEach(() => {
    statsForLinks.mockReset().mockResolvedValue(new Map());
    groupBy.mockReset().mockResolvedValue([]);
  });

  it('estimates leaves from the drop below the synced peak when no events are recorded', async () => {
    groupBy.mockResolvedValue([peak('a', 80), peak('b', 20)]);
    const [campaign] = await observe([
      { inviteLinks: [link('a', 60), link('b', 25)] },
    ]);
    // Link b grew past its last snapshot: nobody is known to have left.
    expect(campaign.membershipObservation).toEqual({
      joined: 105,
      left: 20,
      estimated: true,
    });
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace', inviteLinkId: { in: ['a', 'b'] } },
      }),
    );
  });

  it('prefers recorded events and estimates only the links without them', async () => {
    statsForLinks.mockResolvedValue(
      new Map([
        ['a', { joined: 10, left: 1 }],
        ['b', { joined: 0, left: 0 }],
      ]),
    );
    groupBy.mockResolvedValue([peak('b', 40)]);
    const result = await observe([
      { inviteLinks: [link('a', 9)] },
      { inviteLinks: [link('b', 30)] },
    ]);
    expect(result.map((row) => row.membershipObservation)).toEqual([
      { joined: 10, left: 1, estimated: false },
      { joined: 40, left: 10, estimated: true },
    ]);
    expect(groupBy.mock.calls[0][0].where.inviteLinkId).toEqual({ in: ['b'] });
  });

  it('stays unknown instead of zero without a usable history', async () => {
    groupBy.mockResolvedValue([
      peak('single', 5, 1),
      peak('empty', 0),
      peak('unknown', 50),
      peak('narrowed', 50),
    ]);
    const result = await observe([
      { inviteLinks: [link('none', 5)] },
      { inviteLinks: [link('single', 5)] },
      { inviteLinks: [link('empty', 0)] },
      { inviteLinks: [link('unknown', 0)], countsUnavailable: true },
      { inviteLinks: [link('narrowed', 5)], linksNarrowed: true },
      { inviteLinks: [] },
    ]);
    expect(result.map((row) => row.membershipObservation)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('does not count a peak above the member limit as people who left', async () => {
    groupBy.mockResolvedValue([peak('a', 90)]);
    const [campaign] = await observe([{ inviteLinks: [link('a', 40, 50)] }]);
    expect(campaign.membershipObservation).toEqual({
      joined: 50,
      left: 10,
      estimated: true,
    });
  });
});
