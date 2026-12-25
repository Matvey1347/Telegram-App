import type { TelegramAdSaleOrigin } from "@telegram-system/shared";
import { expandAdSaleDateRange } from "@/lib/features/growth/ad-sales-bulk-date-builder";
import type { SalePlacementDraft } from "./ad-sale-types";
export type AdSaleModalDraft = {
  /** The key the sale goes out under; a draft saved on the server carries it to other devices. */
  checkoutKey?: string;
  leads?: boolean;
  leadPrice?: string;
  leadCount?: string;
  leadCurrency?: string;
  externalSale?: boolean;
  externalChannelOwner?: string;
  externalAmount?: string;
  advertiserTelegram: string;
  advertiserContact: string;
  selectedAdvertiserId: string | null;
  assignedMemberId: string;
  saleOrigin: TelegramAdSaleOrigin;
  financeSkipped?: boolean;
  /** «Оплата будет позже»: the price stays, the payment is recorded another time. Never together with `financeSkipped`. */
  paymentLater?: boolean;
  accountId: string;
  paymentDate?: string;
  paymentTime?: string;
  channelSelectionMode: "network" | "channels";
  selectedNetworkId: string;
  selectedChannelIds: string[];
  placementDateRange: { from: string; to: string };
  placementDates?: string[];
  /** The day was chosen by hand or by the opened slot; otherwise the window suggested it and may move it. */
  dayChosen?: boolean;
  postMode: "shared" | "individual" | "none";
  placements: SalePlacementDraft[];
  networkPricingMode: "total" | "per-placement";
  networkTotalPrice: string;
  /** The total was typed or erased by hand; otherwise it follows the price list. */
  priceTyped?: boolean;
};

export function normalizeAdSaleModalDraft(
  value: unknown,
): AdSaleModalDraft | null {
  const draft = value as Partial<AdSaleModalDraft>;
  if (!Array.isArray(draft.placements)) return null;
  const placements = draft.placements.map((placement) => ({
    ...placement,
    ...restoredTime(placement),
    inviteLinkUrl: placement.inviteLinkUrl ?? "",
  }));
  return {
    ...(draft as AdSaleModalDraft),
    leads: draft.leads === true,
    leadPrice: draft.leadPrice ?? "",
    leadCount: draft.leadCount ?? "",
    leadCurrency: draft.leadCurrency ?? "",
    externalSale: draft.externalSale === true,
    externalChannelOwner: draft.externalChannelOwner ?? "",
    externalAmount: draft.externalAmount ?? "",
    advertiserTelegram: draft.advertiserTelegram ?? "",
    advertiserContact: draft.advertiserContact ?? "",
    selectedAdvertiserId: draft.selectedAdvertiserId ?? null,
    assignedMemberId: draft.assignedMemberId ?? "",
    saleOrigin: draft.saleOrigin ?? "DIRECT",
    financeSkipped: draft.financeSkipped ?? false,
    paymentLater: draft.paymentLater === true && !draft.financeSkipped,
    accountId: draft.accountId ?? "",
    paymentDate: typeof draft.paymentDate === "string" ? draft.paymentDate : undefined,
    paymentTime: typeof draft.paymentTime === "string" ? draft.paymentTime : undefined,
    channelSelectionMode: draft.channelSelectionMode ?? "channels",
    selectedNetworkId: draft.selectedNetworkId ?? "",
    selectedChannelIds:
      draft.selectedChannelIds ?? placements.map((item) => item.channelId),
    placementDateRange: draft.placementDateRange ?? { from: "", to: "" },
    placementDates: [
      ...new Set(
        draft.placementDates ??
          expandAdSaleDateRange(
            draft.placementDateRange ?? { from: "", to: "" },
          ),
      ),
    ].sort(),
    // An older draft does not say it: its day stays.
    dayChosen: draft.dayChosen ?? true,
    postMode: draft.postMode ?? "shared",
    placements,
    networkPricingMode: draft.networkPricingMode ?? "per-placement",
    networkTotalPrice: draft.networkTotalPrice ?? "",
    // An older draft does not say it: its total stays, also an erased one.
    priceTyped: draft.priceTyped ?? (Boolean(draft.networkTotalPrice) || placements.some((item) => Number(item.recommendedPrice) > 0)),
  };
}

/** A half-typed time comes back as the default one, and then nobody has chosen it. */
function restoredTime({ time, autoTime }: SalePlacementDraft): Pick<SalePlacementDraft, "time" | "autoTime"> {
  const valid = normalizeDraftTime(time);
  return valid ? { time: valid, ...(autoTime ? { autoTime } : {}) } : { time: "12:00", autoTime: { time: "12:00", free: false } };
}

function normalizeDraftTime(value: string | null | undefined) {
  const match = String(value ?? "").match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function hasMeaningfulAdSaleDraft(
  draft: AdSaleModalDraft,
  initialValue?: AdSaleModalDraft | null,
) {
  if (initialValue)
    return JSON.stringify(draft) !== JSON.stringify(initialValue);
  return Boolean(
    draft.externalChannelOwner?.trim() || draft.externalAmount ||
    draft.advertiserContact.trim() ||
    draft.selectedNetworkId ||
    draft.selectedChannelIds.length ||
    draft.placements.length,
  );
}
