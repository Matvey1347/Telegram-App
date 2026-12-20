import { TelegramInviteCampaignService } from './telegram-invite-campaign.service';

// Seam: PrismaService mock. Two workspaces: a link of workspace B that points
// at a campaign of workspace A (historic row) must not feed A's metrics.
describe('TelegramInviteCampaignService.recalculateCampaignMetricsById', () => {
  const links = [
    { workspaceId: 'A', joinedCount: 5, requestedCount: 0 },
    { workspaceId: 'B', joinedCount: 100, requestedCount: 0 },
  ];
  const build = () => {
    const prisma = {
      adCampaign: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          workspaceId: 'A',
          priceInPrimaryCurrency: 50,
        }),
        update: jest.fn().mockImplementation(async (a) => a),
      },
      telegramInviteLink: {
        findMany: jest.fn().mockImplementation(async ({ where }) =>
          links.filter(
            (l) => !where.workspaceId || l.workspaceId === where.workspaceId,
          ),
        ),
      },
    };
    const service = new TelegramInviteCampaignService(
      prisma as never,
      {} as never,
      {} as never,
    );
    return { prisma, service };
  };

  it('counts only links of the campaign workspace', async () => {
    const { prisma, service } = build();
    await service.recalculateCampaignMetricsById('c1');
    expect(prisma.telegramInviteLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { adCampaignId: 'c1', workspaceId: 'A' },
      }),
    );
    expect(prisma.adCampaign.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ joinedCount: 5, cpa: 10 }),
      }),
    );
  });
});
