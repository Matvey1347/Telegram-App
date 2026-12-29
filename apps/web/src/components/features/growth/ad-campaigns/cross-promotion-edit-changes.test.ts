import type { CreateCrossPromotionPlanPayload, CrossPromotionPlan } from "@telegram-system/shared";
import { expect, it } from "vitest";
import { publicationEditDetails } from "./cross-promotion-edit-changes";

const post = (text: string) => ({ title: "", text, imageUrls: [], buttonRows: [] });
const target = { telegramChannelId: "channel", promoId: null, inviteLinkId: "link" };
const plan = { targets: [target], publicationPost: { ...post("Mine"), partnerPostSource: "CUSTOM", partnerPublicationPost: post("Old custom") } } as unknown as CrossPromotionPlan;

it("keeps the partner mode and post when saving alongside a publication edit", () => {
  const payload = { kind: "DIRECT_MUTUAL", title: "VP", targets: [{ ...target, promoId: "promo" }],
    publicationPost: { ...post("Changed mine"), partnerPostSource: "PROMO", partnerPublicationPost: post("Promo post") } } as unknown as CreateCrossPromotionPlanPayload;
  expect(publicationEditDetails(plan, payload)).toMatchObject({ targets: payload.targets, partnerPostSource: "PROMO" });
  const custom = { ...payload, targets: [target], publicationPost: { ...payload.publicationPost, partnerPostSource: "CUSTOM" as const, partnerPublicationPost: post("Edited custom") } };
  expect(publicationEditDetails(plan, custom)).toMatchObject({ partnerPublicationPost: post("Edited custom") });
});

it("does not treat temporary legacy row ids as changes", () => {
  const payload = { kind: "DIRECT_MUTUAL", title: "VP", targets: [{ ...target, clientId: "legacy-temporary" }],
    publicationPost: { ...plan.publicationPost } } as CreateCrossPromotionPlanPayload;
  expect(publicationEditDetails(plan, payload)).not.toHaveProperty("targets");
});
