import { buildChannelBreakEven } from './dashboard-channel-break-even';

const activity = (joined: number, departures: number) => ({
  inviteLinkId: 'link',
  joined,
  departures,
  arrivals: joined + 10,
  requests: joined + 10,
  audienceAtStart: 0,
});

const receipt = {
  id: 'receipt',
  type: 'income',
  telegramChannelId: 'one',
  category: 'Channel advertising revenue',
  categoryRef: null,
  amount: 100,
  amountInPrimaryCurrency: 200,
};

describe('dashboard channel break-even inputs', () => {
  it('accepts already-valued recognized slices once and excludes voided and unrelated income', () => {
    const payment = {
      id: 'payment',
      workspaceId: 'workspace',
      status: 'ACTIVE',
    };
    const rows = buildChannelBreakEven({
      workspaceId: 'workspace',
      channels: [
        { id: 'one', title: 'News' },
        { id: 'two', title: 'Music' },
      ],
      revenue: [
        {
          ...receipt,
          amount: 30,
          amountInPrimaryCurrency: 60,
          telegramAdSalePayment: payment,
        },
        {
          ...receipt,
          telegramChannelId: 'two',
          amount: 50,
          amountInPrimaryCurrency: 100,
          telegramAdSalePayment: payment,
        },
        { ...receipt, telegramAdSalePayment: { ...payment, status: 'VOIDED' } },
        {
          ...receipt,
          telegramAdSalePayment: { ...payment, workspaceId: 'another' },
        },
        {
          ...receipt,
          telegramChannelId: null,
          telegramAdSalePayment: payment,
        },
        { ...receipt, category: 'Ad Sales', amountInPrimaryCurrency: 15 },
        { ...receipt, category: 'Other income' },
        { ...receipt, telegramChannelId: null },
      ],
      trafficLinks: [],
      subscriberChanges: [],
    });

    expect(rows.map(({ adRevenue }) => adRevenue)).toEqual([75, 100]);
  });

  it('uses only net subscriber change and counts VP arrivals separately', () => {
    const rows = buildChannelBreakEven({
      workspaceId: 'workspace',
      channels: [
        { id: 'one', title: 'News' },
        { id: 'two', title: 'Music' },
        { id: 'three', title: 'Art' },
        { id: 'four', title: 'Culture' },
      ],
      revenue: [],
      trafficLinks: [
        {
          channelId: 'one',
          kind: 'MUTUAL_PROMOTION',
          activity: activity(4, 2),
        },
        { channelId: 'one', kind: 'MUTUAL_PROMOTION' },
        { channelId: 'one', kind: 'FOLDERS', activity: activity(6, 1) },
        { channelId: 'two', kind: 'AD_CAMPAIGNS', activity: activity(30, 3) },
        { channelId: 'three', kind: 'MUTUAL_PROMOTION' },
      ],
      subscriberChanges: [
        {
          telegramChannelId: 'one',
          opening: 1000,
          closing: 800,
          openingAt: new Date('2026-11-02T00:00:00Z'),
          closingAt: new Date('2026-11-04T00:00:00Z'),
          partial: false,
        },
        {
          telegramChannelId: 'four',
          opening: 800,
          closing: 1000,
          openingAt: new Date('2026-11-02T00:00:00Z'),
          closingAt: new Date('2026-11-04T00:00:00Z'),
          partial: true,
        },
      ],
    });

    expect(rows).toMatchObject([
      {
        id: 'one',
        subscriberLoss: 200,
        subscriberChange: { opening: 1000, closing: 800 },
        mutualPromotionArrivals: 14,
        mutualPromotionCoverage: 'partial',
      },
      {
        id: 'two',
        subscriberLoss: null,
        subscriberChange: null,
        mutualPromotionArrivals: 0,
      },
      {
        id: 'three',
        subscriberLoss: null,
        subscriberChange: null,
        mutualPromotionArrivals: null,
      },
      {
        id: 'four',
        subscriberLoss: 0,
        subscriberChange: { partial: true },
        mutualPromotionArrivals: 0,
      },
    ]);
  });

  it('uses saved VP results once per link and excludes flagged test channels', () => {
    const rows = buildChannelBreakEven({
      workspaceId: 'workspace',
      channels: [
        { id: 'one', title: 'News', photoUrl: '/news.webp' },
        { id: 'sandbox', title: 'Sandbox', isTest: true },
      ],
      revenue: [receipt],
      trafficLinks: [
        {
          channelId: 'one',
          inviteLinkId: 'folder',
          kind: 'FOLDERS',
          activity: activity(80, 0),
        },
        {
          channelId: 'one',
          inviteLinkId: 'direct',
          kind: 'MUTUAL_PROMOTION',
          activity: activity(100, 0),
        },
        {
          channelId: 'one',
          inviteLinkId: 'historic',
          kind: 'MUTUAL_PROMOTION',
          configuredForMutualPromotion: false,
        },
      ],
      promotionArrivals: [
        { channelId: 'one', inviteLinkId: 'folder', arrivals: 3 },
        {
          channelId: 'one',
          inviteLinkId: 'direct',
          arrivals: 9,
          partial: true,
        },
      ],
      subscriberChanges: [],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'one',
      avatarPresentation: { type: 'image', url: '/news.webp' },
      mutualPromotionArrivals: 12,
      mutualPromotionCoverage: 'partial',
    });
  });
});
