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
 */
export function dealGroupAmount(
  group: CalendarEvent[],
): { money: DisplayMoney; partial: boolean } | undefined {
  const [first] = group;
  const placements = group.map((event) => event.placementAmount);
  const comparable =
    placements.every((money): money is DisplayMoney => Boolean(money) && !money?.rateUnavailable) &&
    placements.every((money) => money.currency === placements[0]?.currency);
  if (!comparable) {
    const single = first?.placementAmount ?? first?.dealAmount;
    return group.length === 1 && single ? { money: single, partial: false } : undefined;
  }
  const sum = placements.reduce((total, money) => total + cents(money!.amount), 0);
  const deal = first.dealAmount;
  if (deal && !deal.rateUnavailable && deal.currency === placements[0]!.currency && cents(deal.amount) === sum) {
    return { money: deal, partial: false };
  }
  const money = { amount: String(sum / 100), currency: placements[0]!.currency };
  return { money, partial: Boolean(deal) && group.length > 0 && cents(deal!.amount) !== sum };
}
