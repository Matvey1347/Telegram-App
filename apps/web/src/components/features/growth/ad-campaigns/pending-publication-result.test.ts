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
