import type { TelegramChannel } from "@/lib/api";

const price = (estimatedPrice: number | null, expectedViews: number | null, postsSampleCount = 5) =>
  ({ estimatedPrice, expectedViews, postsSampleCount, dataQuality: expectedViews ? "READY" : "NOT_ENOUGH_DATA" });

/** Test data: an invented channel as the list endpoint returns it. */
export function testChannel(id: string, extra: Record<string, unknown> = {}, preview: Record<string, unknown> = {}, economics: Record<string, unknown> = {}) {
  return {
    id, title: `Channel ${id}`, currentSubscribersCount: 1200, photoUrl: null, adminLinks: [{ id: "a" }], isActive: true,
    preview: {
      canPostMessages: true, sourcesCount: 1,
      systemBotConnection: { connected: true, status: "CONNECTED" },
      audience: { subscribersCount: 1200, viewRate: 12.5, reactionRate: 1.4 },
      audienceTrend: { periodDays: 30, metrics: { subscribers: { current: 1200, previous: 1250, absoluteChange: -50, percentChange: -4 }, reach: { current: 90, previous: 100, absoluteChange: -10, percentChange: -10 } } },
      bookingSchedule: { draftTotal: 2, pendingJoinRequests: 7, lastScheduledAt: "2090-01-10T12:00:00.000Z", aiPosting: { autopilot: "ON", newAutopilotPostsRequireBot: true, scheduledTransports: { BOT: 1, MTPROTO: 0, UNKNOWN: 0 } } },
      financialSummary: { assetEconomics: {
        currency: "UAH", revenue: 500, invested: 1000, adSpend: 1000, purchasePrice: 0, paybackPercent: 50, estimatedAdsRemaining: 4, remainingToBreakEven: 500, conversionUnavailable: false,
        formatPricing: { currency: "UAH", cpm: 200, h24: price(120, 600), h48: price(150.5, 750), h72: price(175, 875), permanent: price(null, null, 1) },
        ...economics,
      } },
      ...preview,
    },
    ...extra,
  } as unknown as TelegramChannel;
}
