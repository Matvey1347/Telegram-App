import { campaignDetailMetrics } from './ad-campaign-detail-metrics';
import { campaignLinkFunnels } from './ad-campaign-link-funnels';

const NOW = new Date('2026-10-20T00:00:00Z');
const joinedAt = new Date('2026-10-02T00:00:00Z');
const members = (inviteLinkId: string, total: number, stayed: number) =>
  Array.from({ length: total }, (_, i) => ({
    inviteLinkId,
    joinedAt,
    leftAt: i < stayed ? null : new Date('2026-10-03T00:00:00Z'),
  }));
const link = (id: string, joinedCount: number, requestedCount: number) => ({
  id,
  name: `link ${id}`,
  joinedCount,
  requestedCount,
  lastSyncedAt: NOW,
});
const campaign = {
  id: 'c1',
  workspaceId: 'w1',
  startedAt: new Date('2026-10-01T00:00:00Z'),
  placementDate: null,
  endedAt: null,
};

describe('funnel by invite link', () => {
  it('finds the losing step of each link without views', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([...members('a', 10, 3), ...members('b', 10, 10)]);
    const rows = await campaignLinkFunnels(
      { telegramInviteLinkMember: { findMany } } as never,
      campaign,
      [link('a', 40, 40), link('b', 4, 100), link('c', 1, 2)],
      [],
      NOW,
    );

    expect(
      rows.map((r) => [
        r.inviteLinkId,
        r.requests,
        r.subscribers,
        r.retention7d,
        r.bottleneck.bottleneck,
        r.bottleneck.status,
      ]),
    ).toEqual([
      ['a', 40, 40, 0.3, 'subscribers_to_retained', 'bottleneck'],
      ['b', 100, 4, 1, 'requests_to_subscribers', 'bottleneck'],
      ['c', 2, 1, null, null, 'insufficient_data'],
    ]);
    expect(rows[0].bottleneck.steps.map((s) => s.step)).toEqual([
      'requests_to_subscribers',
      'subscribers_to_retained',
    ]);
    expect(findMany.mock.calls[0][0].where).toEqual({
      workspaceId: 'w1',
      inviteLinkId: { in: ['a', 'b', 'c'] },
    });
  });
});

describe('campaign retention step', () => {
  it('reads the stored retention7d as a percent, not a share', async () => {
    const prisma = {
      adCampaignInviteLinkWindow: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkMember: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const { analytics } = await campaignDetailMetrics(prisma as never, {
      price: 10,
      currency: 'USD',
      inviteLinks: [],
      joinedCount: 200,
      requestedCount: 300,
      sourcePostViews: 10000,
      retention7d: 30,
    });

    expect(analytics.bottleneck.bottleneck).toBe('subscribers_to_retained');
  });
});
