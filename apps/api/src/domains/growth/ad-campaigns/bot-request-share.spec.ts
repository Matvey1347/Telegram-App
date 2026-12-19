import { campaignBotRequestShares } from './bot-request-share';
import { campaignDetailMetrics } from './ad-campaign-detail-metrics';

const row = (adCampaignId: string, views: number | null, requested = 219) => ({
  adCampaignId,
  inviteLinkId: 'bot-link',
  baselineRequestedCount: 0,
  inviteLink: { requestedCount: requested },
  adCampaign: { sourcePostViews: views },
});

const prismaWith = (rows: ReturnType<typeof row>[], own = 'ad1') => ({
  adCampaignBotInviteLink: {
    findMany: jest
      .fn()
      .mockResolvedValueOnce([{ inviteLinkId: 'bot-link', adCampaignId: own }])
      .mockResolvedValue(rows),
  },
  telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
  adCampaignInviteLinkWindow: { findMany: jest.fn().mockResolvedValue([]) },
});

describe('campaignBotRequestShares', () => {
  it('splits the bot link requests between two ads and a VP-sized source by reach, sum equals total', async () => {
    const prisma = prismaWith([
      row('ad1', 1000),
      row('ad2', 3000),
      row('vp', 6000),
    ]);
    const shares = await campaignBotRequestShares(prisma as never, 'w', [
      'ad1',
      'ad2',
    ]);
    expect(shares.get('ad1')).toBe(22);
    expect(shares.get('ad2')).toBe(66);
    expect(shares.get('vp')).toBe(131);
    expect([...shares.values()].reduce((a, b) => a + b, 0)).toBe(219);
  });

  it('is empty for campaigns without a tracked bot link', async () => {
    const prisma = {
      adCampaignBotInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
    };
    expect(
      (await campaignBotRequestShares(prisma as never, 'w', ['x'])).size,
    ).toBe(0);
  });
});

describe('campaignDetailMetrics bot requests', () => {
  it('credits an ad only with its reach share, not the whole bot total', async () => {
    const prisma = prismaWith([row('ad1', 100), row('ad2', 119)]);
    const { analytics } = await campaignDetailMetrics(prisma as never, {
      id: 'ad1',
      workspaceId: 'w',
      inviteLinks: [],
      requestedCount: 0,
      joinedCount: 0,
      price: 0,
    });
    expect(analytics.requestedCount).toBe(100);
    expect(analytics.requestedCount).toBeLessThan(219);
  });
});
