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
  memberLimit: null,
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
      [link('a', 40, 0), link('b', 4, 100), link('c', 1, 2)],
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
      ['b', 104, 4, 1, 'requests_to_subscribers', 'bottleneck'],
      ['c', 3, 1, null, null, 'insufficient_data'],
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

describe('campaign bottleneck', () => {
  const metrics = async (patch: object) => {
    const prisma = {
      adCampaignInviteLinkWindow: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkMember: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    return campaignDetailMetrics(prisma as never, {
      price: 10,
      currency: 'USD',
      inviteLinks: [],
      joinedCount: 200,
      requestedCount: 300,
      sourcePostViews: 10000,
      retention7d: 90,
      ...patch,
    });
  };

  it('reads the stored retention7d as a percent, not a share', async () => {
    const { analytics } = await metrics({ retention7d: 30 });
    expect(analytics.bottleneck.bottleneck).toBe('subscribers_to_retained');
  });

  it('still counts requests that were already approved', async () => {
    const { analytics } = await metrics({ requestedCount: 0 });
    expect(analytics.bottleneck.status).toBe('ok');
    expect(analytics.bottleneck.steps[1].rate).toBe(1);
  });

  it('counts approved and pending requests the same way in the panel and link rows', async () => {
    const { analytics } = await metrics({
      inviteLinks: [link('a', 20, 25), link('b', 2, 1)],
    });
    const rows = analytics.linkFunnels;
    expect(analytics.funnel.requests).toBe(48);
    expect(analytics.funnel.requests).toBe(rows.reduce((sum, r) => sum + r.requests!, 0));
    expect(analytics.funnel.requestsToSubscribers).toBeCloseTo(22 / 48);
    expect(analytics.bottleneck.steps.find((s) => s.step === 'requests_to_subscribers')?.rate).toBeCloseTo(22 / 48);
    expect(analytics.requestedCount).toBe(26);
  });
});
