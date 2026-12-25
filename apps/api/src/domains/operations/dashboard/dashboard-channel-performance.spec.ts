import { buildDashboardChannelPerformance } from './dashboard-channel-performance';

it('reports channels that earn recognized ad revenue even when they did not buy ads', () => {
  const channels = [
    { id: 'one', title: 'One' },
    { id: 'two', title: 'Two' },
  ];
  const rows = buildDashboardChannelPerformance({
    channels,
    ownChannels: channels,
    campaigns: [
      {
        telegramChannel: channels[1],
        priceInPrimaryCurrency: 25,
        joinedCount: 5,
        attributedCount: 10,
      },
    ],
    revenueByChannel: new Map([
      ['one', 300],
      ['two', 50],
    ]),
    revenue: [
      { telegramChannelId: 'one', amountInPrimaryCurrency: 100 },
      { telegramChannelId: 'one', amountInPrimaryCurrency: 50 },
      { telegramChannelId: 'two', amountInPrimaryCurrency: 50 },
    ],
    periodDays: 30,
  });
  expect(
    rows.map(({ id, revenue, net, campaigns, cpa }) => ({
      id,
      revenue,
      net,
      campaigns,
      cpa,
    })),
  ).toEqual([
    { id: 'one', revenue: 150, net: 150, campaigns: 0, cpa: null },
    { id: 'two', revenue: 50, net: 25, campaigns: 1, cpa: 2.5 },
  ]);
});
