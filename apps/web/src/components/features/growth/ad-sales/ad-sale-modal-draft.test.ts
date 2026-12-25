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

  it.each([
    ["no client link", {}],
    ["a client link", { clientLink: { advertiserId: "client-1", linkId: "a", label: "Cooking", own: {} } }],
  ])("does not save a draft with %s again when it is only opened", (_name, link) => {
    const config = { namespace: "ad-sale-reopen", workspaceId: "workspace-1", schemaVersion: 1, normalize: normalizeAdSaleModalDraft };
    // As the window writes it: every field, and the client's link only when there is one.
    const form: AdSaleModalDraft = { leads: true, leadPrice: "5", leadCount: "10", leadCurrency: "EUR", externalSale: false, externalChannelOwner: "",
      externalAmount: "", ...link, ...baseDraft, financeSkipped: false, paymentDate: "2026-08-01", paymentTime: "09:45", placementDates: ["2026-08-26"] };
    const draft = { id: "draft-1", schemaVersion: 1, createdAt: "2026-08-01T10:00:00.000Z", updatedAt: "2026-08-01T10:00:00.000Z", form };
    window.localStorage.clear();
    vi.useFakeTimers({ now: new Date("2026-08-01T10:00:00.000Z") });
    writeWorkspaceModalDraft(window.localStorage, config, draft);

    vi.setSystemTime(new Date("2026-08-02T10:00:00.000Z"));
    const [opened] = readWorkspaceModalDrafts(window.localStorage, config);
    writeWorkspaceModalDraft(window.localStorage, config, { ...opened, form });
    expect(readWorkspaceModalDrafts(window.localStorage, config)[0].updatedAt).toBe("2026-08-01T10:00:00.000Z");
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
});
