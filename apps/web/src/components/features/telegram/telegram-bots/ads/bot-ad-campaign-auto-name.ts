import { placementDayMonth } from "@/components/features/growth/ad-campaigns/placement-link-name";
import { trackingLinkTitle } from "@/components/features/growth/ad-campaigns/cross-promotion-auto-title";

/** Auto campaign name «day/month//promo»; the date is skipped while unknown. */
export function botAdCampaignAutoName(date: string, promoTitle: string): string {
  const promo = promoTitle.trim();
  if (!promo) return "";
  const dayMonth = placementDayMonth(date);
  return dayMonth === "—" ? promo : `${dayMonth}//${promo}`;
}

/** The title to apply, or null when the user's own text must stay. */
export function nextBotAdCampaignTitle(
  current: string,
  lastAutomatic: string | null,
  generated: string,
): string | null {
  return trackingLinkTitle(current, lastAutomatic, generated);
}
