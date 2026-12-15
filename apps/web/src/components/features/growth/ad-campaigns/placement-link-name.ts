/** Telegram accepts at most 32 characters for an invite-link title. */
const TELEGRAM_LINK_TITLE_LIMIT = 32;

/**
 * Expected views of one link: the publishers' average views are split between
 * the promo placements sharing a publication and multiplied by the number of
 * exits (publications) of the placement.
 */
export function estimatedPlacementViews(
  baseViews: number | null | undefined,
  promoCount = 1,
  exits = 1,
): number | null {
  if (baseViews == null || !Number.isFinite(baseViews)) return null;
  return Math.round((baseViews * Math.max(1, exits)) / Math.max(1, promoCount));
}

/** `ISO date` -> `day/month`; an unknown date stays a dash. */
export function placementDayMonth(date: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})/.exec(date);
  return match ? `${Number(match[2])}/${Number(match[1])}` : "—";
}

/** Auto name «day/month//partner//views», trimmed to Telegram's title limit. */
export function placementLinkName(input: {
  date: string;
  partner: string;
  views?: number | null;
}): string {
  const head = `${placementDayMonth(input.date)}//`;
  const tail = `//${input.views == null ? "—" : Math.round(input.views)}`;
  const room = Math.max(1, TELEGRAM_LINK_TITLE_LIMIT - Array.from(head + tail).length);
  return head + Array.from(input.partner.trim()).slice(0, room).join("") + tail;
}
