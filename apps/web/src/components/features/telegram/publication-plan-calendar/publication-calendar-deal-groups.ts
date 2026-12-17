import type { DisplayMoney, TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";

type CalendarEvent = TelegramPublicationPlanCalendarEvent;

/**
 * One advertising deal placed on several channels at the same minute is one
 * calendar tile; every other event stays a tile of its own. Placements of one
 * deal at different times become one tile per time.
 */
export function groupDealEvents(events: CalendarEvent[]): CalendarEvent[][] {
  const groups = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const key =
      event.kind === "AD" && event.adSaleId
        ? `ad:${event.adSaleId}:${event.scheduledAt.slice(0, 16)}`
        : `event:${event.id}`;
    const group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }
  return [...groups.values()];
}

function cents(amount: string) {
  return Math.round(Number(amount) * 100);
}

/**
 * The tile amount: the whole deal when the tile's placements add up to it,
 * otherwise the sum of the tile's placements marked as a part of the deal.
 * Money is never dropped: with mixed currencies the deal total is shown.
 */
export function dealGroupAmount(
  group: CalendarEvent[],
): { money: DisplayMoney; partial: boolean } | undefined {
  const [first] = group;
  const deal = first?.dealAmount;
  const placements = group.map((event) => event.placementAmount);
  const sameCurrency =
    placements.every((money): money is DisplayMoney => Boolean(money)) &&
    placements.every((money) => money.currency === placements[0]?.currency);
  if (!sameCurrency) {
    if (deal) return { money: deal, partial: false };
    const single = first?.placementAmount;
    return group.length === 1 && single ? { money: single, partial: false } : undefined;
  }
  const { currency } = placements[0]!;
  const sum = placements.reduce((total, money) => total + cents(money!.amount), 0);
  const unavailable = placements.some((money) => money!.rateUnavailable);
  if (deal && deal.currency === currency && cents(deal.amount) === sum) {
    return { money: deal, partial: false };
  }
  const money: DisplayMoney = { amount: String(sum / 100), currency, ...(unavailable ? { rateUnavailable: true } : {}) };
  return { money, partial: Boolean(deal) && cents(deal!.amount) !== sum };
}
