import type { AddCrossPromotionPendingPublicationPayload, CrossPromotionPlan } from "@telegram-system/shared";
import { postFingerprint } from "./cross-promotion-edit-changes";

/** PostgreSQL jsonb can reorder keys inside media and buttons without changing a post. */
export const stablePostFingerprint = (post: Parameters<typeof postFingerprint>[0]) => JSON.stringify(
  JSON.parse(postFingerprint(post)),
  (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))) : value,
);

/** A replay may return a publication from an earlier request with different content. */
export function matchesPendingPublication(plan: CrossPromotionPlan, pendingId: string, requested: AddCrossPromotionPendingPublicationPayload) {
  const saved = (requested.target ? plan.publicationPost?.partnerPublications : plan.publicationPost?.publisherPublications)?.find((item) => item.id === pendingId);
  if (!saved) return false;
  if (requested.target && (!saved.target || saved.target.telegramChannelId !== requested.target.telegramChannelId
    || (requested.target.clientId && saved.target.clientId !== requested.target.clientId)
    || saved.target.promoId !== requested.target.promoId || saved.target.inviteLinkId !== requested.target.inviteLinkId
    || saved.target.publisherChannelId !== requested.target.publisherChannelId)) return false;
  const post = { ...requested.post, title: requested.post.title?.trim() || plan.title };
  const slots = (items: typeof saved.placements) => items.map((item) => JSON.stringify([
    item.telegramChannelId, Date.parse(item.scheduledAt), item.deleteAt ? Date.parse(item.deleteAt) : null,
    item.telegramAdProductId ?? null, item.expectedViews ?? null,
  ])).sort();
  return stablePostFingerprint(saved.post) === stablePostFingerprint(post)
    && JSON.stringify(slots(saved.placements)) === JSON.stringify(slots(requested.placements));
}
