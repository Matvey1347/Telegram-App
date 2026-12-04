type Channel = {
  id: string;
  title: string;
  username?: string | null;
  photoUrl?: string | null;
  purchaseTransaction?: { amountInPrimaryCurrency: unknown } | null;
};

type Campaign = {
  telegramChannel: Channel;
  priceInPrimaryCurrency: unknown;
  joinedCount: number;
};

const dec = (value: unknown) => Number(value ?? 0);

export function buildDashboardChannelPerformance(input: {
  campaigns: Campaign[];
  channels: Channel[];
  ownChannels: Channel[];
  revenueByChannel: Map<string, number>;
  revenue: {
    telegramChannelId?: string | null;
    amountInPrimaryCurrency: unknown;
  }[];
  periodDays: number;
}) {
  const adByChannel = new Map<
    string,
    {
      id: string;
      title: string;
      username?: string | null;
      photoUrl?: string | null;
      spend: number;
      joined: number;
      campaigns: number;
    }
  >();
  const channelRow = ({ id, title, username, photoUrl }: Channel) => ({
    id,
    title,
    username,
    photoUrl,
    spend: 0,
    joined: 0,
    campaigns: 0,
  });
  for (const campaign of input.campaigns) {
    const channel = campaign.telegramChannel;
    const current = adByChannel.get(channel.id) ?? channelRow(channel);
    current.spend += dec(campaign.priceInPrimaryCurrency);
    current.joined += campaign.joinedCount;
    current.campaigns += 1;
    adByChannel.set(channel.id, current);
  }
  const periodRevenue = new Map<string, number>();
  for (const receipt of input.revenue) {
    if (!receipt.telegramChannelId) continue;
    periodRevenue.set(
      receipt.telegramChannelId,
      (periodRevenue.get(receipt.telegramChannelId) ?? 0) +
        dec(receipt.amountInPrimaryCurrency),
    );
  }
  for (const channel of input.channels) {
    if (!adByChannel.has(channel.id) && periodRevenue.has(channel.id))
      adByChannel.set(channel.id, channelRow(channel));
  }
  const ownChannelById = new Map(
    input.ownChannels.map((channel) => [channel.id, channel]),
  );
  return [...adByChannel.values()]
    .map((channel) => {
      const revenue = periodRevenue.get(channel.id) ?? 0;
      const allTimeRevenue = input.revenueByChannel.get(channel.id) ?? 0;
      const acquisitionCost = dec(
        ownChannelById.get(channel.id)?.purchaseTransaction
          ?.amountInPrimaryCurrency,
      );
      const remaining = Math.max(0, acquisitionCost - allTimeRevenue);
      const net = revenue - channel.spend;
      const monthlyNet = (net / input.periodDays) * 30;
      return {
        ...channel,
        revenue,
        allTimeRevenue,
        acquisitionCost,
        net,
        remainingToBreakEven: remaining,
        projectedPaybackMonths: monthlyNet > 0 ? remaining / monthlyNet : null,
        cpa: channel.joined > 0 ? channel.spend / channel.joined : null,
      };
    })
    .sort((a, b) => b.net - a.net)
    .slice(0, 6);
}
