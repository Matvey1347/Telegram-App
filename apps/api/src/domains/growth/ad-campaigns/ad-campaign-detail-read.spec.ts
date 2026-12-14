import { AdCampaignDetailRead } from './ad-campaign-detail-read';

it('values detail spend, CPA and active CPA at the campaign placement date', async () => {
  const placementDate = new Date('2026-07-26T08:00:00Z');
  const row = {
    id: 'campaign', workspaceId: 'workspace', title: 'Placement',
    currency: 'USD', price: 18, activeCpa: 3, joinedCount: 6, placementDate,
    startedAt: new Date('2026-07-25T08:00:00Z'), createdAt: new Date('2026-07-24T08:00:00Z'),
    telegramChannel: { kpiCurrency: 'USD', targetCpa: 4 },
    inviteLinks: [], advertisingChannels: [], advertisingTelegramChannels: [],
  };
  const findFirst = jest.fn().mockResolvedValue(row);
  const prepareHistoricalRateSources = jest.fn().mockResolvedValue(new Map([
    [placementDate.toISOString(), { getRate: () => 41 }],
  ]));
  const service = new AdCampaignDetailRead(
    { adCampaign: { findFirst }, adCampaignInviteLinkWindow: { findMany: async () => [] } } as never,
    { hasCampaignPromoStorage: async () => true } as never,
    { preloadAdmissionViewAnalytics: async () => new Map() } as never,
    { prepareHistoricalRateSources } as never,
  );

  const detail = await service.findOne('workspace', 'campaign', 'UAH');

  expect(detail.resultMoney).toMatchObject({
    currency: 'UAH', spend: 738, cpa: 123, activeCpa: 123,
    kpi: { targetCpa: 164, status: 'good' },
  });
  expect(detail.price).toBe(18);
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'campaign', workspaceId: 'workspace' } }));
  expect(prepareHistoricalRateSources).toHaveBeenCalledWith('workspace', [placementDate]);
});
