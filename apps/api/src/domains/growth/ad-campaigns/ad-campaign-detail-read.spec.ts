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
  // With a window the only raw query asks which windows count; without one it reads the history peaks.
  const queryRaw = jest.fn().mockResolvedValue(windowed ? [{ id: 'window' }] : [{
    adCampaignId: 'campaign', peakJoinedCount: 12, peakRequestedCount: 0, peakTotalAttributed: 12,
  }]);
  const service = new AdCampaignDetailRead(
    {
      telegramChannel: { findMany: async () => [] }, adCampaign: { findFirst },
      adCampaignInviteLinkWindow: {
        findMany: async () => windowed ? [{ id: 'window', inviteLinkId: 'invite', joinedCount: 6, pendingCount: 0 }] : [],
      },
      telegramInviteLinkMember: { findMany: async () => [] },
      $queryRaw: queryRaw,
    } as never,
    { hasCampaignPromoStorage: async () => true } as never,
    { preloadAdmissionViewAnalytics: async () => new Map() } as never,
    { prepareHistoricalRateSources } as never,
  );

  const detail = await service.findOne('workspace', 'campaign', 'UAH');

  // Without these flags a never-observed counter reads as a measured zero.
  expect(findFirst.mock.calls[0][0].include.inviteLinks.select).toMatchObject({
    joinedObserved: true, requestedObserved: true, joinedObservedAt: true, requestedObservedAt: true,
  });

  expect(detail.resultMoney).toMatchObject({
    currency: 'UAH', spend: 738, cpa: 123, activeCpa: 123, peakCpa: windowed ? null : 61.5,
    kpi: { targetCpa: 164, status: 'good' },
  });
  expect(detail.price).toBe(18);
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'campaign', workspaceId: 'workspace' } }));
  expect(prepareHistoricalRateSources).toHaveBeenCalledWith('workspace', [placementDate]);
  expect(queryRaw).toHaveBeenCalledTimes(1);
});

it('measures activation against the joins the card shows, within the member limit', async () => {
  const row = {
    id: 'campaign', workspaceId: 'workspace', title: 'Limited', currency: 'USD', price: 18, joinedCount: 627,
    placementDate: new Date('2026-07-26T08:00:00Z'), createdAt: new Date('2026-07-24T08:00:00Z'),
    telegramChannel: null, inviteLinks: [{ id: 'invite', joinedCount: 627, memberLimit: 50, requestedCount: 0 }],
    advertisingChannels: [], advertisingTelegramChannels: [],
  };
  const preloadAdmissionViewAnalytics = jest.fn().mockResolvedValue(new Map());
  const service = new AdCampaignDetailRead(
    {
      adCampaignBotInviteLink: { findMany: async () => [] }, adCampaign: { findFirst: async () => row },
      telegramChannel: { findMany: async () => [] },
      adCampaignInviteLinkWindow: { findMany: async () => [] },
      telegramInviteLinkMember: { findMany: async () => [] },
      $queryRaw: async () => [],
    } as never,
    { hasCampaignPromoStorage: async () => true } as never,
    { preloadAdmissionViewAnalytics } as never,
    {} as never,
  );
  await service.findOne('workspace', 'campaign');
  expect(preloadAdmissionViewAnalytics.mock.calls[0][3]).toEqual(new Map([['campaign', 50]]));
});
