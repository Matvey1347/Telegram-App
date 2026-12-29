import { afterEach, describe, expect, it, vi } from "vitest";
import { readWorkspaceModalDrafts, writeWorkspaceModalDraft } from "@/lib/workspace-modal-drafts";
import {
  hasMeaningfulAdSaleDraft,
  normalizeAdSaleModalDraft,
  type AdSaleModalDraft,
} from "./ad-sale-modal-draft";

const baseDraft = {
  advertiserTelegram: "",
  advertiserContact: "",
  selectedAdvertiserId: null,
  assignedMemberId: "",
  saleOrigin: "DIRECT",
  accountId: "account-1",
  channelSelectionMode: "channels",
  selectedNetworkId: "",
  selectedChannelIds: [],
  placementDateRange: { from: "2026-08-26", to: "2026-08-26" },
  postMode: "shared",
  placements: [],
  networkPricingMode: "total",
  networkTotalPrice: "0",
} satisfies AdSaleModalDraft;

describe("Ad Sale draft normalization", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("repairs legacy placement times", () => {
    const normalized = normalizeAdSaleModalDraft({
      ...baseDraft,
      placements: [{ time: "9:05" }],
    });
    expect(normalized?.placements[0]?.time).toBe("09:05");
  });

  it("takes the days of an older draft from its range, and keeps a draft without any day so", () => {
    const placementDateRange = { from: "2026-08-26", to: "2026-08-27" };
    expect(normalizeAdSaleModalDraft({ ...baseDraft, placementDateRange })?.placementDates).toEqual(["2026-08-26", "2026-08-27"]);
    expect(normalizeAdSaleModalDraft({ ...baseDraft, placementDateRange, placementDates: [] })?.placementDates).toEqual([]);
  });

  it("round-trips the explicit cash receipt date separately from placement dates", () => {
    const normalized = normalizeAdSaleModalDraft({ ...baseDraft, paymentDate: "2026-08-01", paymentTime: "09:45" });
    expect(normalized).toMatchObject({
      paymentDate: "2026-08-01", paymentTime: "09:45",
      placementDateRange: { from: "2026-08-26", to: "2026-08-26" },
    });
  });

  it("keeps the currency of a lead price and the written posts put aside", () => {
    const writtenPost = { draft: { text: "ad" }, separate: true };
    const normalized = normalizeAdSaleModalDraft({ ...baseDraft, leadPrice: "5", leadCurrency: "EUR", placements: [{ time: "09:05", writtenPost }] });
    expect(normalized).toMatchObject({ leadPrice: "5", leadCurrency: "EUR", placements: [{ writtenPost }] });
    expect(normalizeAdSaleModalDraft({ ...baseDraft, leadPrice: "5" })?.leadCurrency).toBe("");
  });

  it("keeps whether a lead price came from a client channel in a draft", () => {
    expect(normalizeAdSaleModalDraft({ ...baseDraft, leadPrice: "5", leadPriceSource: "channel", leadPriceAdvertiserId: "client" }))
      .toMatchObject({ leadPriceSource: "channel", leadPriceAdvertiserId: "client" });
  });

  it.each([
    ["no client link", {}],
    ["a client link", { clientLink: { advertiserId: "client-1", linkId: "a", label: "Cooking", own: {} } }],
  ])("does not save a draft with %s again when it is only opened", (_name, link) => {
    const config = { namespace: "ad-sale-reopen", workspaceId: "workspace-1", schemaVersion: 1, normalize: normalizeAdSaleModalDraft };
    // As the window writes it: every field, and the client's link only when there is one.
    const form: AdSaleModalDraft = { leads: true, leadPrice: "5", leadCount: "10", leadCurrency: "EUR", externalSale: false, externalChannelOwner: "",
      externalAmount: "", ...link, ...baseDraft, financeSkipped: false, paymentLater: false, paymentDate: "2026-08-01", paymentTime: "09:45",
      placementDates: ["2026-08-26"], dayChosen: true, priceTyped: true };
    const draft = { id: "draft-1", schemaVersion: 1, createdAt: "2026-08-01T10:00:00.000Z", updatedAt: "2026-08-01T10:00:00.000Z", form };
    window.localStorage.clear();
    vi.useFakeTimers({ now: new Date("2026-08-01T10:00:00.000Z") });
    writeWorkspaceModalDraft(window.localStorage, config, draft);

    vi.setSystemTime(new Date("2026-08-02T10:00:00.000Z"));
    const [opened] = readWorkspaceModalDrafts(window.localStorage, config);
    writeWorkspaceModalDraft(window.localStorage, config, { ...opened, form });
    expect(readWorkspaceModalDrafts(window.localStorage, config)[0].updatedAt).toBe("2026-08-01T10:00:00.000Z");
  });

  it("takes a chosen link of the client for an answer, and pressing the empty choice for none", () => {
    const link = { advertiserId: "client-1", linkId: "", label: "", own: {} };
    expect(hasMeaningfulAdSaleDraft({ ...baseDraft, clientLink: link }, baseDraft)).toBe(false);
    expect(hasMeaningfulAdSaleDraft({ ...baseDraft, clientLink: { ...link, linkId: "a" } }, baseDraft)).toBe(true);
    // One publication without a link, the others with the link of the deal: that was chosen.
    expect(hasMeaningfulAdSaleDraft({ ...baseDraft, clientLink: { ...link, own: { p1: "" } } }, baseDraft)).toBe(true);
  });

  it("does not treat prop-derived seed values as user changes", () => {
    const seeded = {
      ...baseDraft,
      advertiserContact: "@seeded_client",
      selectedAdvertiserId: "advertiser-1",
      selectedChannelIds: ["channel-1"],
      placements: [
        {
          key: "placement:channel-1:2026-08-26",
          channelId: "channel-1",
          date: "2026-08-26",
          time: "12:00",
          timezone: "Europe/Warsaw",
          productId: "product-1",
          expectedViews: 1_000,
          targetCpm: "10",
          recommendedPrice: "10",
          minimumPrice: "10",
          agreedPrice: "10",
          pricingMode: "CPM" as const,
          manualPriceReason: "",
          warnings: [],
          conflict: null,
          agreedPriceManuallyEdited: false,
        },
      ],
    };

    expect(hasMeaningfulAdSaleDraft(seeded, seeded)).toBe(false);
    expect(
      hasMeaningfulAdSaleDraft(
        { ...seeded, advertiserContact: "@changed_client" },
        seeded,
      ),
    ).toBe(true);
  });

  it("does not take what the window counted by itself for an answer, and takes every answer (#9895)", () => {
    const place = {
      key: "placement:channel-1:2026-08-26", channelId: "channel-1", date: "2026-08-26", time: "12:00", timezone: "UTC", productId: "product-1",
      expectedViews: 1_000, targetCpm: "10", recommendedPrice: "10", minimumPrice: "10", agreedPrice: "10", pricingMode: "CPM" as const,
      manualPriceReason: "", warnings: [], conflict: null, agreedPriceManuallyEdited: false, autoTime: { time: "12:00", free: false },
    };
    const opened: AdSaleModalDraft = { ...baseDraft, selectedChannelIds: ["channel-1"], placementDates: ["2026-08-26"], dayChosen: false,
      networkTotalPrice: "10", priceTyped: false, placements: [place] };
    // The price list answered, the total followed it, a free day and time were found.
    const counted = { ...place, key: "placement:channel-1:2026-08-27", date: "2026-08-27", time: "18:10", autoTime: { time: "18:10", free: true },
      expectedViews: 250, targetCpm: "12", recommendedPrice: "170.5", minimumPrice: "90", agreedPrice: "170.5", quotedCurrency: "UAH", warnings: ["Low reach"], conflict: "busy" };
    const filled: AdSaleModalDraft = { ...opened, networkTotalPrice: "171", placementDates: ["2026-08-27"],
      placementDateRange: { from: "2026-08-27", to: "2026-08-27" }, placements: [counted] };
    expect(hasMeaningfulAdSaleDraft(filled, opened)).toBe(false);
    // The same figures in another order of fields are still nobody's answer.
    expect(hasMeaningfulAdSaleDraft({ ...filled, placements: [Object.fromEntries(Object.entries(counted).reverse()) as typeof counted] }, opened)).toBe(false);

    const answersGiven: Partial<AdSaleModalDraft>[] = [
      { priceTyped: true }, { networkTotalPrice: "", priceTyped: true }, { dayChosen: true }, { assignedMemberId: "member-2" }, { accountId: "account-2" },
      { saleOrigin: "REPEAT" }, { financeSkipped: true }, { leadPrice: "5" }, { postMode: "none" }, { paymentDate: "2026-08-01" },
      { placements: [{ ...counted, autoTime: undefined }] }, { placements: [{ ...counted, time: "19:00" }] }, { placements: [{ ...counted, productId: "product-2" }] },
      { placements: [{ ...counted, inviteLinkUrl: "https://t.me/+abc" }] }, { placements: [{ ...counted, telegramPostId: "post-1" }] },
      { placements: [{ ...counted, managedPostDraft: { title: "Ad", text: "Ad", imageUrls: [], buttonRows: [] } }] },
      // Where the post is, is an answer without any post: "later", "none", "from the bot".
      ...(["later", "none", "bot"] as const).map(postSource => ({ placements: [{ ...counted, postSource }] })),
      { placements: [{ ...counted, postCreativeId: "creative-1" }] },
      { networkPricingMode: "per-placement", placements: [{ ...counted, agreedPrice: "150", agreedPriceManuallyEdited: true }] },
    ];
    for (const answer of answersGiven) expect([answer, hasMeaningfulAdSaleDraft({ ...filled, ...answer }, opened)]).toEqual([answer, true]);
  });
});

describe("a sale paid later (#9888)", () => {
  const restored = (more: object) => normalizeAdSaleModalDraft({ ...baseDraft, ...more })!;

  it("opens an older draft as before: neither free nor paid later, and unchanged", () => {
    expect(restored({})).toMatchObject({ financeSkipped: false, paymentLater: false, accountId: "account-1" });
    expect(hasMeaningfulAdSaleDraft(restored({}), restored({ paymentLater: false }))).toBe(false);
  });

  it("keeps the switch and the account, and never both kinds at once", () => {
    expect(restored({ paymentLater: true, accountId: "account-2" })).toMatchObject({ paymentLater: true, financeSkipped: false, accountId: "account-2" });
    expect(restored({ paymentLater: true, financeSkipped: true })).toMatchObject({ paymentLater: false, financeSkipped: true });
  });

  it("keeps lead deferral and the placement choice through a saved draft", () => {
    expect(restored({ leads: true, financeSkipped: true, paymentLater: true, placementPaymentLater: true }))
      .toMatchObject({ leads: true, financeSkipped: true, paymentLater: true, placementPaymentLater: true });
  });

  it("counts the switch and its account as answers", () => {
    const opened = restored({});
    expect(hasMeaningfulAdSaleDraft({ ...opened, paymentLater: true }, opened)).toBe(true);
    expect(hasMeaningfulAdSaleDraft({ ...opened, financeSkipped: true }, opened)).toBe(true);
    const later = restored({ paymentLater: true });
    expect(hasMeaningfulAdSaleDraft({ ...later, accountId: "" }, later)).toBe(true);
  });
});
