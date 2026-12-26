import type { CrossPromotionPlan, TelegramAdvertiser } from "@telegram-system/shared";
import { canonicalTelegramUsername } from "../../../crm/crm-client-field";

export type Partner = { key: string; name: string; username: string; advertiserId: string | null; photoUrl: string | null; known: boolean };

const username = (value: string | null | undefined) => canonicalTelegramUsername(value ?? "");
const newestFirst = (plans: readonly CrossPromotionPlan[]) => plans
  .filter((plan) => plan.kind === "DIRECT_MUTUAL").sort((a, b) => Date.parse(b.scheduledAt) - Date.parse(a.scheduledAt));

const planPartner = (plan: CrossPromotionPlan): Partner | null => {
  const handle = username(plan.advertiser?.telegramUsername ?? plan.partnerTelegramUsername);
  const name = plan.advertiser?.displayName?.trim() || handle;
  if (!name) return null;
  return { key: handle || plan.advertiser!.id, name, username: handle, advertiserId: plan.advertiser?.id ?? null, photoUrl: plan.advertiser?.photoUrl ?? null, known: true };
};

export const crmPartner = (advertiser: TelegramAdvertiser): Partner => ({
  key: username(advertiser.telegramUsername) || advertiser.id, name: advertiser.displayName, username: username(advertiser.telegramUsername),
  advertiserId: advertiser.id, photoUrl: advertiser.photoUrl ?? null, known: false,
});

const unique = (partners: readonly Partner[]) => partners.filter((partner, index) => partners.findIndex(({ key }) => key === partner.key) === index);

/** Partners of earlier promotions first (latest on top), then clients found in the CRM. */
export function matchPartners(plans: readonly CrossPromotionPlan[], found: readonly TelegramAdvertiser[], query: string) {
  const search = query.trim().toLowerCase().replace(/^@+/, "");
  const past = newestFirst(plans).flatMap((plan) => planPartner(plan) ?? [])
    .filter((partner) => `${partner.name} ${partner.username}`.toLowerCase().includes(search));
  return unique([...past, ...found.map(crmPartner)]).slice(0, 6);
}

/** The promotion "repeat" copies: the latest one that really went to the schedule. */
export const lastPromotion = (plans: readonly CrossPromotionPlan[]) =>
  newestFirst(plans).find((plan) => plan.status !== "DRAFT" && plan.status !== "CANCELLED" && planPartner(plan)) ?? null;
export const promotionPartner = planPartner;

/** The same partner already stands in one of these channels at the same minute. */
export function findSamePromotion(
  plans: readonly CrossPromotionPlan[],
  partner: { username: string; advertiserId: string | null },
  slots: ReadonlyArray<{ channelId: string; at: number }>,
) {
  const handle = username(partner.username);
  return newestFirst(plans).find((plan) => {
    if (plan.status === "DRAFT" || plan.status === "CANCELLED") return false;
    const other = planPartner(plan);
    if (!other || !(handle ? other.username === handle : partner.advertiserId && other.advertiserId === partner.advertiserId)) return false;
    const placements = plan.publicationPost.publisherPublications?.flatMap((item) => item.placements) ?? plan.publicationPost.publisherPlacements ?? [];
    return placements.some((item) => slots.some((slot) => slot.channelId === item.telegramChannelId && slot.at === Date.parse(item.scheduledAt)));
  }) ?? null;
}

/** The known partner a form names, for their photo and full name. */
export const findPartner = (plans: readonly CrossPromotionPlan[], found: readonly TelegramAdvertiser[], form: { username: string; advertiserId: string | null }) => {
  const handle = username(form.username);
  return [...newestFirst(plans).flatMap((plan) => planPartner(plan) ?? []), ...found.map(crmPartner)]
    .find((partner) => form.advertiserId ? partner.advertiserId === form.advertiserId : handle && partner.username === handle);
};
