import type { CrossPromotionPlan, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { expect, it } from "vitest";
import { buildCrossPromotionPlanPayload } from "./cross-promotion-plan-payload";

const post = (text: string): TelegramSystemBotPostDraft => ({ title: "", text, imageUrls: [], buttonRows: [] });
const placement = (telegramChannelId: string, scheduledAt: string, deleteAt: string | null = null) =>
  ({ telegramChannelId, telegramAdProductId: null, scheduledAt, deleteAt, expectedViews: null });
const target = { telegramChannelId: "promoted", promoId: "promo", inviteLinkId: "link" };

function build(overrides: Partial<Parameters<typeof buildCrossPromotionPlanPayload>[0]> = {}, state: object = {}) {
  return buildCrossPromotionPlanPayload({
    kind: "DIRECT_MUTUAL", initial: null, effectiveTitle: "VP", advertiserId: "crm", allowPending: false, deferred: false,
    deferredExits: [], canSaveDraft: false, uniqueLinks: false, ownPosts: [], publicationPost: post("Ours"),
    publisherPlacements: [placement("own-1", "2030-01-02T10:00:00.000Z", "2030-01-03T10:00:00.000Z")], additionalPlacements: [],
    mainPublicationId: "publisher-1", partnerPlacements: [placement("partner", "2030-01-01T10:00:00.000Z", "2030-01-04T10:00:00.000Z")],
    resolvedTarget: () => undefined,
    state: { iconId: null, outboundMode: "CUSTOM", outboundPost: post("Theirs"), partnerTelegram: " @p ", post: post("Ours"),
      publisherIds: ["own-1"], targets: [target], ...state } as never,
    ...overrides,
  });
}

it("starts at our first post and tracks until the last deletion of either side", () => {
  expect(build()).toMatchObject({
    advertiserId: "crm", partnerTelegramUsername: "@p",
    scheduledAt: "2030-01-02T10:00:00.000Z", trackingEndsAt: "2030-01-04T10:00:00.000Z",
    publicationPost: { title: "VP", partnerPublicationPost: { text: "Theirs" }, publisherPublications: [{ id: "publisher-1", post: { title: "VP", text: "Ours" } }] },
  });
});

it("gives every own channel with its own link its own post and no partner side", () => {
  const first = placement("own-1", "2030-01-02T10:00:00.000Z"), second = placement("own-2", "2030-01-02T12:00:00.000Z");
  const payload = build({ kind: "OWN_CHANNELS", advertiserId: null, uniqueLinks: true, ownPosts: [post("One"), post("Two")],
    publisherPlacements: [first, second], partnerPlacements: [] }, { publisherIds: ["own-1", "own-2"] });
  expect(payload?.publicationPost.publisherPublications).toMatchObject([
    { id: "publisher-own-1", post: { text: "One" }, placements: [first] },
    { id: "publisher-own-2", post: { text: "Two" }, placements: [second] },
  ]);
  expect(payload).toMatchObject({ advertiserId: null, partnerTelegramUsername: null, trackingEndsAt: null, publicationPost: { partnerPublications: [] } });
});

it("keeps an exit added later as a debt that replaces the saved one", () => {
  const payload = build({ allowPending: true, deferred: true, initial: { targets: [], publicationPost: {} } as unknown as CrossPromotionPlan,
    deferredExits: [{ id: "old-debt" }], additionalPlacements: [{ id: "later", post: post(""), answer: { source: "later", laterChosen: true }, placements: [placement("own-1", "2030-01-05T10:00:00.000Z")] }] });
  expect(payload?.publicationPost.publisherPublications).toHaveLength(1);
  expect(payload).toMatchObject({ pendingPlacements: [{ clientId: "later", side: "MINE" }], replacedPendingIds: ["old-debt", "publisher-1", "later"] });
});

it("is nothing to send without a publication of our side", () => {
  expect(build({ uniqueLinks: true, publisherPlacements: [] })).toBeNull();
});
