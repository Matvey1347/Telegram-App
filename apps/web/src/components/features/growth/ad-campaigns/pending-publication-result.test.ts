import { expect, it } from "vitest";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { matchesPendingPublication } from "./pending-publication-result";

it("confirms a partner debt only when the saved post and tracking target match", () => {
  const post = { title: "Promo", text: "Join https://t.me/+example", imageUrls: [], buttonRows: [] };
  const target = { telegramChannelId: "channel", promoId: "promo", inviteLinkId: "link" };
  const payload = { post, target, placements: [] };
  const plan = { title: "VP", publicationPost: { publisherPublications: [], partnerPublications: [{ id: "pending", ...payload }] } } as unknown as CrossPromotionPlan;
  expect(matchesPendingPublication(plan, "pending", payload)).toBe(true);
  expect(matchesPendingPublication(plan, "pending", { ...payload, target: { ...target, inviteLinkId: "other" } })).toBe(false);
});

it("accepts equivalent media and buttons after database key reordering", () => {
  const post = { title: "Photo", text: "Text", imageUrls: [], mediaItems: [{ kind: "PHOTO" as const, url: "https://cdn/a.png" }], buttonRows: [[{ text: "Open", url: "https://t.me/+a", style: "default" as const }]] };
  const stored = { ...post, mediaItems: [{ url: "https://cdn/a.png", kind: "PHOTO" as const }], buttonRows: [[{ style: "default" as const, url: "https://t.me/+a", text: "Open" }]] };
  const plan = { title: "VP", publicationPost: { publisherPublications: [{ id: "pending", post: stored, placements: [] }] } } as unknown as CrossPromotionPlan;
  expect(matchesPendingPublication(plan, "pending", { post, placements: [] })).toBe(true);
  expect(matchesPendingPublication(plan, "pending", { post: { ...post, mediaItems: [{ kind: "PHOTO", url: "https://cdn/other.png" }] }, placements: [] })).toBe(false);
});
