import { AdCampaignDetailRead } from './ad-campaign-detail-read';

it.each([false, true])('values detail amounts on the placement date (invite window: %s)', async (windowed) => {
  const placementDate = new Date('2026-07-26T08:00:00Z');
  const row = {
    id: 'campaign', workspaceId: 'workspace', title: 'Placement',
    currency: 'USD', price: 18, activeCpa: 3, joinedCount: 6, placementDate,
    startedAt: new Date('2026-07-25T08:00:00Z'), createdAt: new Date('2026-07-24T08:00:00Z'),
    telegramChannel: { kpiCurrency: 'USD', targetCpa: 4 },
    inviteLinks: [{ id: 'invite', joinedCount: 6, requestedCount: 0 }],
    advertisingChannels: [], advertisingTelegramChannels: [],
  };
  const findFirst = jest.fn().mockResolvedValue(row);
  const prepareHistoricalRateSources = jest.fn().mockResolvedValue(new Map([
    [placementDate.toISOString(), { getRate: () => 41 }],
  ]));
  const queryRaw = jest.fn().mockResolvedValue([{
    adCampaignId: 'campaign', peakJoinedCount: 12, peakRequestedCount: 0, peakTotalAttributed: 12,
  }]);
  const service = new AdCampaignDetailRead(
    {
      adCampaign: { findFirst },
      adCampaignInviteLinkWindow: {
        findMany: async () => windowed ? [{ inviteLinkId: 'invite', joinedCount: 6, pendingCount: 0 }] : [],
      },
      $queryRaw: queryRaw,
    } as never,
    { hasCampaignPromoStorage: async () => true } as never,
    { preloadAdmissionViewAnalytics: async () => new Map() } as never,
    { prepareHistoricalRateSources } as never,
  );

  const detail = await service.findOne('workspace', 'campaign', 'UAH');

  expect(detail.resultMoney).toMatchObject({
    currency: 'UAH', spend: 738, cpa: 123, activeCpa: 123, peakCpa: windowed ? null : 61.5,
    kpi: { targetCpa: 164, status: 'good' },
  });
  expect(detail.price).toBe(18);
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'campaign', workspaceId: 'workspace' } }));
  expect(prepareHistoricalRateSources).toHaveBeenCalledWith('workspace', [placementDate]);
  expect(queryRaw).toHaveBeenCalledTimes(windowed ? 0 : 1);
});

it('applies the invite link limit when reading campaign details', async () => {
  const row = {
    id: 'campaign', workspaceId: 'workspace', currency: 'USD', price: 0,
    inviteLinks: [{ id: 'invite', joinedCount: 627, requestedCount: 0, memberLimit: 500 }],
    advertisingChannels: [], advertisingTelegramChannels: [],
  };
  const findFirst = jest.fn(async ({ include }: any) => ({
    ...row,
    inviteLinks: row.inviteLinks.map((link) => Object.fromEntries(
      Object.entries(link).filter(([key]) => include.inviteLinks.select[key]),
    )),
  }));
  const service = new AdCampaignDetailRead(
    { adCampaign: { findFirst }, adCampaignInviteLinkWindow: { findMany: async () => [] }, $queryRaw: async () => [] } as never,
    { hasCampaignPromoStorage: async () => true } as never,
    { preloadAdmissionViewAnalytics: async () => new Map() } as never,
    { prepareHistoricalRateSources: async () => new Map() } as never,
  );

  const detail = await service.findOne('workspace', 'campaign', 'USD');
  expect(detail.analytics.joinedCount).toBe(500);
});
