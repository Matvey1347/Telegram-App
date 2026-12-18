import { ensureDefaultCampaignInviteWindows } from './ad-campaign-invite-window-sync';

describe('ensureDefaultCampaignInviteWindows', () => {
  it('creates a window from the campaign start day for links that have none', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'link-1',
        adCampaign: {
          id: 'camp-1',
          startedAt: new Date('2026-11-12T22:30:00Z'),
          placementDate: null,
          workspace: { timezone: 'Europe/Kyiv' },
        },
      },
      {
        id: 'link-2',
        adCampaign: { id: 'camp-2', startedAt: null, placementDate: null, workspace: { timezone: 'UTC' } },
      },
    ]);
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { telegramInviteLink: { findMany }, adCampaignInviteLinkWindow: { createMany } };

    await ensureDefaultCampaignInviteWindows(prisma as never, 'ws-1', ['ch-1']);

    expect(findMany.mock.calls[0][0].where).toMatchObject({
      workspaceId: 'ws-1', telegramChannelId: { in: ['ch-1'] }, isRevoked: false,
      adCampaign: { endedAt: null }, campaignWindows: { none: {} },
    });
    expect(createMany).toHaveBeenCalledWith({
      data: [{
        adCampaignId: 'camp-1', inviteLinkId: 'link-1', fromDate: '2026-11-13',
        timezone: 'Europe/Kyiv', currentRequests: false,
      }],
      skipDuplicates: true,
    });
  });

  it('does nothing without channels', async () => {
    const prisma = { telegramInviteLink: { findMany: jest.fn() }, adCampaignInviteLinkWindow: { createMany: jest.fn() } };
    await ensureDefaultCampaignInviteWindows(prisma as never, 'ws-1', []);
    expect(prisma.telegramInviteLink.findMany).not.toHaveBeenCalled();
  });
});
