import { ensureDefaultCampaignInviteWindows } from './ad-campaign-invite-window-sync';

describe('ensureDefaultCampaignInviteWindows', () => {
  it('creates a window from the campaign start day for links that have none', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'link-1', campaignWindows: [{ adCampaignId: 'old-camp' }],
        adCampaign: {
          id: 'camp-1',
          startedAt: new Date('2026-11-12T22:30:00Z'),
          placementDate: null,
          workspace: { timezone: 'Europe/Kyiv' },
        },
      },
      {
        id: 'link-2', campaignWindows: [],
        adCampaign: { id: 'camp-2', startedAt: null, placementDate: null, workspace: { timezone: 'UTC' } },
      },
    ]);
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    // Only links reused from an earlier campaign come back from this query.
    const $queryRaw = jest.fn().mockResolvedValue([{ id: 'link-1' }, { id: 'link-2' }]);
    const prisma = { $queryRaw, telegramInviteLink: { findMany }, adCampaignInviteLinkWindow: { createMany } };

    await ensureDefaultCampaignInviteWindows(prisma as never, 'ws-1', ['ch-1']);

    expect(findMany.mock.calls[0][0].where).toMatchObject({
      workspaceId: 'ws-1', telegramChannelId: { in: ['ch-1'] },
      adCampaignId: { not: null },
    });
    expect(findMany.mock.calls[0][0].where).not.toHaveProperty('adCampaign');
    expect(findMany.mock.calls[0][0].where).not.toHaveProperty('isRevoked');
    expect(createMany).toHaveBeenCalledWith({
      data: [{
        adCampaignId: 'camp-1', inviteLinkId: 'link-1', fromDate: '2026-11-13',
        timezone: 'Europe/Kyiv', currentRequests: false,
      }],
      skipDuplicates: true,
    });
  });

  it('gives no window to a link that only one campaign ever had', async () => {
    const findMany = jest.fn().mockResolvedValue([{
      id: 'link-4', campaignWindows: [],
      adCampaign: { id: 'camp-4', startedAt: new Date('2026-12-07T00:00:00Z'), placementDate: null, workspace: { timezone: 'UTC' } },
    }]);
    const createMany = jest.fn();
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([]), telegramInviteLink: { findMany }, adCampaignInviteLinkWindow: { createMany } };
    expect(await ensureDefaultCampaignInviteWindows(prisma as never, 'ws-1', ['ch-1'])).toBe(0);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('skips links that already have a window of the same campaign', async () => {
    const findMany = jest.fn().mockResolvedValue([{
      id: 'link-3', campaignWindows: [{ adCampaignId: 'camp-3' }],
      adCampaign: { id: 'camp-3', startedAt: new Date('2026-11-12T10:00:00Z'), placementDate: null, workspace: { timezone: 'UTC' } },
    }]);
    const createMany = jest.fn();
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'link-3' }]), telegramInviteLink: { findMany }, adCampaignInviteLinkWindow: { createMany } };
    expect(await ensureDefaultCampaignInviteWindows(prisma as never, 'ws-1', ['ch-1'])).toBe(0);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('does nothing without channels', async () => {
    const prisma = { telegramInviteLink: { findMany: jest.fn() }, adCampaignInviteLinkWindow: { createMany: jest.fn() } };
    await ensureDefaultCampaignInviteWindows(prisma as never, 'ws-1', []);
    expect(prisma.telegramInviteLink.findMany).not.toHaveBeenCalled();
  });
});
