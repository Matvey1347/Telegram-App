import { describe, expect, it } from "vitest";
import { emptyCrossPromotionPost } from "./cross-promotion-plan-draft";
import { canSubmitCrossPromotion, formatInvalidCrossPromotionFields, invalidCrossPromotionFields } from "./cross-promotion-submit-validation";

const post = { ...emptyCrossPromotionPost(), text: "A partner publication" };
const noFormat = { formatIds: {}, times: {} };
const argumentsFor = (
  form: Partial<Parameters<typeof canSubmitCrossPromotion>[0]["form"]> = {},
): Parameters<typeof canSubmitCrossPromotion>[0] => ({
  kind: "DIRECT_MUTUAL",
  form: {
    title: "Mutual promotion",
    publisherIds: ["publisher"],
    targets: [],
    post,
    date: "2026-12-01",
    time: "12:00",
    publisherSettings: noFormat,
    outboundMode: "PROMO",
    outboundPost: emptyCrossPromotionPost(),
    ...form,
  },
  productsByChannelId: {},
  desiredPlacements: [{ placements: [{ scheduledAt: "2026-12-01T12:00:00Z" }] }],
  publicationPost: post,
  ownPosts: [],
});

describe("cross-promotion submit validation", () => {
  it("accepts a publisher-only direct placement and rejects invalid dates", () => {
    expect(canSubmitCrossPromotion(argumentsFor())).toBe(true);
    expect(canSubmitCrossPromotion({ ...argumentsFor(), desiredPlacements: [{ placements: [{ scheduledAt: "" }] }] })).toBe(false);
  });

  it("does not block an older draft because of hidden partner channels", () => {
    const oldDraft = { ...argumentsFor().form, partnerIds: ["old-partner"] };
    expect(canSubmitCrossPromotion({ ...argumentsFor(), form: oldDraft })).toBe(true);
  });

  it("requires a tracking link and content for custom partner placements", () => {
    const target = { telegramChannelId: "partner", inviteLinkId: "tracking-link", promoId: "" };
    const customForm = {
      targets: [target],
      outboundMode: "CUSTOM" as const,
    };
    expect(canSubmitCrossPromotion(argumentsFor({ ...customForm, targets: [{ ...target, inviteLinkId: "" }], outboundPost: post }))).toBe(false);
    expect(canSubmitCrossPromotion(argumentsFor(customForm))).toBe(false);
    expect(canSubmitCrossPromotion(argumentsFor({ ...customForm, outboundPost: post }))).toBe(true);
  });

  it("rejects missing generated posts and additional blank posts", () => {
    expect(canSubmitCrossPromotion({ ...argumentsFor(), kind: "OWN_CHANNELS", ownPosts: [post, undefined] })).toBe(false);
    expect(canSubmitCrossPromotion(argumentsFor({ additionalPublisherPosts: [{ id: "second", post: emptyCrossPromotionPost(), settings: noFormat }] }))).toBe(false);
  });

  it("accepts explicit later exits only in v2 with at least one ready post", () => {
    const later = { id: "second", post: emptyCrossPromotionPost(), answer: { source: "later" as const, laterChosen: true as const }, settings: noFormat };
    const mixed = argumentsFor({ additionalPublisherPosts: [later] });
    expect(canSubmitCrossPromotion({ ...mixed, allowPending: true })).toBe(true);
    expect(canSubmitCrossPromotion(mixed)).toBe(false);
    expect(canSubmitCrossPromotion({ ...argumentsFor({ post: emptyCrossPromotionPost(), additionalPublisherPosts: [later] }), allowPending: true })).toBe(false);
    expect(canSubmitCrossPromotion({ ...argumentsFor({ additionalPublisherPosts: [{ ...later, answer: { source: "later" } }] }), allowPending: true })).toBe(false);
    expect(canSubmitCrossPromotion({ ...argumentsFor({ post: emptyCrossPromotionPost(), mainPublication: { id: "main", answer: later.answer }, additionalPublisherPosts: [{ ...later, post }] }), allowPending: true })).toBe(true);
  });

  it("requires an explicit own debt and a ready partner post with a link", () => {
    const empty = emptyCrossPromotionPost();
    const target = { telegramChannelId: "partner", promoId: "promo", inviteLinkId: "link" };
    const form = { post: empty, targets: [target], mainPublication: { id: "main", answer: { source: "later" as const, laterChosen: true as const } } };
    const args = { ...argumentsFor(form), publicationPost: empty, allowPending: true };
    expect(canSubmitCrossPromotion(args)).toBe(true);
    expect(canSubmitCrossPromotion({ ...args, allowPending: false })).toBe(false);
    expect(canSubmitCrossPromotion({ ...args, form: { ...args.form, targets: [{ ...target, inviteLinkId: "" }] } })).toBe(false);
    expect(canSubmitCrossPromotion({ ...args, form: { ...args.form, targets: [{ ...target, promoId: null }] } })).toBe(false);
    expect(canSubmitCrossPromotion({ ...args, form: { ...args.form, mainPublication: { id: "main", answer: { source: "later" } } } })).toBe(false);
  });

  it("requires a selector value for channels that have publication formats", () => {
    const productsByChannelId = { publisher: [{ id: "format" }] };
    expect(canSubmitCrossPromotion({ ...argumentsFor(), productsByChannelId })).toBe(false);
    const form = argumentsFor({ publisherSettings: { ...noFormat, formatIds: { publisher: "format" } } });
    expect(canSubmitCrossPromotion({ ...form, productsByChannelId })).toBe(true);
  });

  it("does not require a format for own-channel promotions, which have no format selector", () => {
    const productsByChannelId = { publisher: [{ id: "format" }] };
    expect(canSubmitCrossPromotion({ ...argumentsFor(), kind: "OWN_CHANNELS", productsByChannelId, ownPosts: [post] })).toBe(true);
  });

  it("names the section that holds each invalid field", () => {
    expect(formatInvalidCrossPromotionFields(["Post text", "Outbound post"])).toBe(
      "My side → Post text, Partner side → Outbound post",
    );
  });

  it("names the fields that block submitting", () => {
    expect(invalidCrossPromotionFields(argumentsFor({ title: " ", date: "" }))).toEqual(["Date"]);
    expect(invalidCrossPromotionFields(argumentsFor())).toEqual([]);
  });
});
