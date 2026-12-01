import type {
  DashboardChannelBreakEven,
  DashboardTrafficKind,
} from '@telegram-system/shared';
import { isDashboardAdvertisingRevenueTransaction } from './dashboard-financial-metrics';
import type { DashboardPromotionArrival } from './dashboard-mutual-promotion';
import type { InviteLinkPeriodActivity } from '../../telegram/telegram-channels/telegram-channel-traffic-period';

type Receipt = {
  id: string;
  type: string;
  category: string;
  categoryRef: { key: string | null; name: string } | null;
  telegramChannelId: string | null;
  amount?: unknown;
  amountInPrimaryCurrency: unknown;
  telegramAdSalePayment?: {
    id: string;
    workspaceId: string;
    status: string;
    allocations?: {
      amount: unknown;
      placement: { telegramChannelId: string };
    }[];
  } | null;
};

type TrafficLink = {
  channelId: string;
  inviteLinkId?: string;
  configuredForMutualPromotion?: boolean;
  kind: DashboardTrafficKind;
  activity?: InviteLinkPeriodActivity;
};

export function buildChannelBreakEven({
  workspaceId,
  channels,
  revenue,
  trafficLinks,
  promotionArrivals = [],
  subscriberChanges,
}: {
  workspaceId: string;
  channels: {
    id: string;
    title: string;
    photoUrl?: string | null;
    isTest?: boolean;
  }[];
  promotionArrivals?: DashboardPromotionArrival[];
  revenue: Receipt[];
  trafficLinks: TrafficLink[];
  subscriberChanges: {
    telegramChannelId: string;
    opening: number;
    closing: number;
    openingAt: Date;
    closingAt: Date;
    partial: boolean;
  }[];
}): DashboardChannelBreakEven[] {
  const revenueByChannel = new Map<string, number>();
  const addRevenue = (channelId: string, amount: number) =>
    revenueByChannel.set(
      channelId,
      (revenueByChannel.get(channelId) ?? 0) + amount,
    );

  for (const receipt of revenue) {
    if (!isDashboardAdvertisingRevenueTransaction(receipt, workspaceId))
      continue;
    const payment = receipt.telegramAdSalePayment;
    const amount = Number(receipt.amountInPrimaryCurrency);
    if (payment) {
      const nativeAmount = Number(receipt.amount);
      if (payment.allocations?.length && nativeAmount > 0) {
        // Apply the receipt's historical currency valuation to its allocated share.
        for (const allocation of payment.allocations) {
          addRevenue(
            allocation.placement.telegramChannelId,
            (amount * Number(allocation.amount)) / nativeAmount,
          );
        }
      } else if (receipt.telegramChannelId) {
        addRevenue(receipt.telegramChannelId, amount);
      }
    } else if (receipt.telegramChannelId) {
      addRevenue(receipt.telegramChannelId, amount);
    }
  }

  const subscriberChangeByChannel = new Map(
    subscriberChanges.map(({ telegramChannelId, ...change }) => [
      telegramChannelId,
      change,
    ]),
  );
  const linksByChannel = new Map<string, TrafficLink[]>();
  for (const link of trafficLinks) {
    const links = linksByChannel.get(link.channelId);
    if (links) links.push(link);
    else linksByChannel.set(link.channelId, [link]);
  }

  const promotionByChannel = new Map<
    string,
    Map<string, DashboardPromotionArrival>
  >();
  for (const observation of promotionArrivals) {
    const { channelId, inviteLinkId } = observation;
    let byLink = promotionByChannel.get(channelId);
    if (!byLink) promotionByChannel.set(channelId, (byLink = new Map()));
    byLink.set(inviteLinkId, observation);
  }

  return channels
    .filter(({ isTest }) => !isTest)
    .map(({ id, title, photoUrl }) => {
      const links = linksByChannel.get(id) ?? [];
      const change = subscriberChangeByChannel.get(id);
      const recordedVp = promotionByChannel.get(id);
      const vpResults = [
        ...Array.from(recordedVp?.values() ?? [], ({ arrivals }) => arrivals),
        ...links
          .filter(
            ({ kind, inviteLinkId, configuredForMutualPromotion }) =>
              kind === 'MUTUAL_PROMOTION' &&
              configuredForMutualPromotion !== false &&
              (!inviteLinkId || !recordedVp?.has(inviteLinkId)),
          )
          .map(({ activity }) => activity?.arrivals ?? null),
      ];
      const measuredArrivals = vpResults.filter(
        (value): value is number => value != null,
      );

      return {
        id,
        title,
        avatarPresentation: photoUrl
          ? { type: 'image', id, url: photoUrl, name: title }
          : null,
        adRevenue: revenueByChannel.get(id) ?? 0,
        subscriberLoss: change
          ? Math.max(0, change.opening - change.closing)
          : null,
        subscriberChange: change
          ? {
              opening: change.opening,
              closing: change.closing,
              openingAt: change.openingAt.toISOString(),
              closingAt: change.closingAt.toISOString(),
              partial: change.partial,
            }
          : null,
        mutualPromotionArrivals:
          vpResults.length === 0
            ? 0
            : measuredArrivals.length > 0
              ? measuredArrivals.reduce((sum, value) => sum + value, 0)
              : null,
        mutualPromotionCoverage:
          vpResults.length === 0
            ? 'none'
            : measuredArrivals.length === vpResults.length &&
                !Array.from(recordedVp?.values() ?? []).some(
                  ({ partial }) => partial,
                )
              ? 'measured'
              : 'partial',
      };
    });
}
