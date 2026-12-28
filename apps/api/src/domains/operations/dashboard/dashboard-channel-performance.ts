type Channel = {
  id: string;
  title: string;
  username?: string | null;
  photoUrl?: string | null;
  purchaseTransaction?: { amountInPrimaryCurrency: unknown } | null;
};

type Campaign = {
  telegramChannel: Channel;
  priceInPrimaryCurrency: number | null;
  joinedCount: number;
  /** Joined plus waiting requests; null while a window of the campaign is not counted. */
  attributedCount: number | null;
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
      spend: number | null;
      joined: number;
      attributed: number | null;
      campaigns: number;
    }
  >();
  const channelRow = ({ id, title, username, photoUrl }: Channel) => ({
    id,
    title,
    username,
    photoUrl,
    spend: 0 as number | null,
    joined: 0,
    attributed: 0 as number | null,
    campaigns: 0,
  });
  for (const campaign of input.campaigns) {
    const channel = campaign.telegramChannel;
    const current = adByChannel.get(channel.id) ?? channelRow(channel);
    current.spend = current.spend === null || campaign.priceInPrimaryCurrency === null
      ? null
      : current.spend + campaign.priceInPrimaryCurrency;
    current.joined += campaign.joinedCount;
    current.attributed = current.attributed === null || campaign.attributedCount === null
      ? null
      : current.attributed + campaign.attributedCount;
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
      const net = channel.spend === null ? null : revenue - channel.spend;
      const monthlyNet = net !== null ? (net / input.periodDays) * 30 : null;
      return {
        ...channel,
        revenue,
        allTimeRevenue,
        acquisitionCost,
        net,
        remainingToBreakEven: remaining,
        projectedPaybackMonths: monthlyNet !== null && monthlyNet > 0 ? remaining / monthlyNet : null,
        cpa: channel.attributed && channel.spend !== null ? channel.spend / channel.attributed : null,
      };
    })
    .sort((a, b) => (b.net ?? -Infinity) - (a.net ?? -Infinity))
    .slice(0, 6);
}
