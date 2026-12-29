import { TelegramInviteCampaignService } from './telegram-invite-campaign.service';

// Seam: PrismaService mock with two workspaces. A historic link of workspace B
// pointing at a campaign of workspace A must neither feed nor rewrite A.
describe('TelegramInviteCampaignService.recalculateCampaignMetricsById', () => {
  const campaigns = [
    { id: 'c1', workspaceId: 'A', priceInPrimaryCurrency: 50 },
  ];
  const links = [
    { workspaceId: 'A', joinedCount: 5, requestedCount: 0 },
    { workspaceId: 'B', joinedCount: 100, requestedCount: 0 },
  ];
  const build = () => {
    const prisma = {
      adCampaign: {
        findFirst: jest.fn().mockImplementation(async ({ where }) =>
          campaigns.find(
            (c) => c.id === where.id && c.workspaceId === where.workspaceId,
          ) ?? null,
        ),
        update: jest.fn().mockImplementation(async (a) => a),
      },
      telegramInviteLink: {
        findMany: jest.fn().mockImplementation(async ({ where }) =>
          links.filter((l) => l.workspaceId === where.workspaceId),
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
    await service.recalculateCampaignMetricsById('c1', 'A');
    expect(prisma.adCampaign.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'c1' },
        data: expect.objectContaining({ joinedCount: 5, cpa: 10 }),
      }),
    );
  });

  it('stores joins and cost within the member limit of each link', async () => {
    const { prisma, service } = build();
    prisma.telegramInviteLink.findMany.mockImplementation(async ({ select }) =>
      [{ joinedCount: 627, memberLimit: 20 }, { joinedCount: 5, memberLimit: null }].map((link) =>
        Object.fromEntries(Object.entries(link).filter(([key]) => select[key]))));
    await service.recalculateCampaignMetricsById('c1', 'A');
    expect(prisma.adCampaign.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ joinedCount: 25, cpa: 2 }) }),
    );
  });

  it('does not read or update a campaign of another workspace', async () => {
    const { prisma, service } = build();
    const result = await service.recalculateCampaignMetricsById('c1', 'B');
    expect(result).toBeNull();
    expect(prisma.adCampaign.update).not.toHaveBeenCalled();
    expect(prisma.telegramInviteLink.findMany).not.toHaveBeenCalled();
  });
  it('detach of a workspace B link leaves campaign A untouched', async () => {
    const { prisma, service } = build();
    (prisma as any).telegramInviteLink.findFirst = jest
      .fn()
      .mockResolvedValue({ id: 'l1', adCampaignId: 'c1' });
    const persistence = {
      updateInviteLinkWithRequestedCountFallback: jest
        .fn()
        .mockResolvedValue({ id: 'l1' }),
    };
    const support = { workspace: jest.fn().mockResolvedValue('B') };
    const detaching = new TelegramInviteCampaignService(
      prisma as never,
      support as never,
      persistence as never,
    );
    await detaching.detachInviteLinkCampaign('user-b', 'l1');
    expect(prisma.adCampaign.update).not.toHaveBeenCalled();
  });
});
