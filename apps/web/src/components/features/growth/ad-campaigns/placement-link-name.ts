/** Telegram accepts at most 32 characters for an invite-link title. */
const TELEGRAM_LINK_TITLE_LIMIT = 32;

/** `ISO date` -> `day/month`; an unknown date stays a dash. */
export function placementDayMonth(date: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})/.exec(date);
  return match ? `${Number(match[2])}/${Number(match[1])}` : "—";
}

/** Auto name «partner//day/month». Views are never part of it: they are counted dynamically. */
export function placementLinkName(input: { date: string; partner: string }): string {
  const tail = `//${placementDayMonth(input.date)}`;
  const room = Math.max(1, TELEGRAM_LINK_TITLE_LIMIT - Array.from(tail).length);
  return Array.from(input.partner.trim()).slice(0, room).join("") + tail;
}

/** Automatic promotion title: partner and date, e.g. «Acme · 5/12». */
export function placementAutoTitle(input: { date: string; partner: string }): string {
  const partner = input.partner.trim();
  const day = placementDayMonth(input.date);
  return [partner, day === "—" ? "" : day].filter(Boolean).join(" · ");
}

/**
 * Display form of a stored auto title «partner · d/m» -> «d/m//partner».
 * Titles in any other form (legacy or renamed) return null and are shown as stored.
 */
export function placementDisplayTitle(title: string): string | null {
  const match = /^(.+?) · (\d{1,2}\/\d{1,2})$/.exec(title.trim());
  return match ? `${match[2]}//${match[1]}` : null;
}
