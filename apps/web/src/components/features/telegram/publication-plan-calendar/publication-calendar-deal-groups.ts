import type { DisplayMoney, TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";

type CalendarEvent = TelegramPublicationPlanCalendarEvent;

/**
 * One advertising deal placed on several channels at the same minute is one
 * calendar tile. V2 also expands VP deliveries, which move as one group
 * only when both the publisher publication and original instant match.
 */
export function groupDealEvents<T extends CalendarEvent>(events: T[], groupVP = false): T[][] {
  const groups = new Map<string, T[]>();
  for (const event of events) {
    const key =
      event.kind === "AD" && event.adSaleId
        ? `ad:${event.adSaleId}:${event.scheduledAt.slice(0, 16)}`
        : groupVP && event.kind === "VP" && event.crossPromotionPlanId && event.publicationId
          ? JSON.stringify([event.crossPromotionPlanId, event.publicationId, event.scheduledAt])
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
 * The tile amounts: the whole deal when the tile's placements add up to it,
 * otherwise the sum of the tile's placements marked as a part of the deal.
 * Money is never dropped: mixed currencies show the deal total when known,
 * otherwise one sum per currency.
 */
export function dealGroupAmount(
  group: CalendarEvent[],
): { amounts: DisplayMoney[]; partial: boolean } | undefined {
  const deal = group[0]?.dealAmount;
  const known = group.flatMap((event) => (event.placementAmount ? [event.placementAmount] : []));
  const currencies = new Set(known.map((money) => money.currency));
  const complete = known.length === group.length;
  if (!complete || currencies.size !== 1) {
    if (deal) return { amounts: [deal], partial: false };
    if (!known.length) return undefined;
    const perCurrency = [...currencies].map((currency): DisplayMoney => {
      const own = known.filter((money) => money.currency === currency);
      const sum = own.reduce((total, money) => total + cents(money.amount), 0);
      return { amount: String(sum / 100), currency, ...(own.some((money) => money.rateUnavailable) ? { rateUnavailable: true } : {}) };
    });
    return { amounts: perCurrency, partial: !complete };
  }
  const currency = known[0].currency;
  const sum = known.reduce((total, money) => total + cents(money.amount), 0);
  if (deal && deal.currency === currency && cents(deal.amount) === sum) {
    return { amounts: [deal], partial: false };
  }
  const money: DisplayMoney = {
    amount: String(sum / 100), currency,
    ...(known.some((item) => item.rateUnavailable) ? { rateUnavailable: true } : {}),
  };
  return { amounts: [money], partial: Boolean(deal) && cents(deal!.amount) !== sum };
}
