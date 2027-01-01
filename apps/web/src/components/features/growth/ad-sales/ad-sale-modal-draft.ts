import type { TelegramAdSaleDraft, TelegramAdSaleOrigin } from "@telegram-system/shared";
import type { WorkspaceFormDraft } from "@/lib/workspace-modal-drafts";
import { expandAdSaleDateRange } from "@/lib/features/growth/ad-sales-bulk-date-builder";
import { isTimeOpen } from "./ad-sale-placement-time";
import { chosenLink, type AdSaleClientLink } from "./ad-sale-client-link";
import type { SalePlacementDraft } from "./ad-sale-types";
export type AdSaleModalDraft = {
  /** The key the sale goes out under; a draft saved on the server carries it to other devices. */
  checkoutKey?: string;
  /** The saved draft on the server that this one is the copy of; known before the list of saved drafts has loaded. */
  savedDraftId?: string;
  leads?: boolean;
  leadPrice?: string;
  leadCount?: string;
  leadCurrency?: string;
  leadPriceSource?: "channel" | "manual";
  leadPriceAdvertiserId?: string | null;
  clientLink?: AdSaleClientLink | null;
  externalSale?: boolean;
  externalChannelOwner?: string;
  externalAmount?: string;
  advertiserTelegram: string;
  advertiserContact: string;
  selectedAdvertiserId: string | null;
  assignedMemberId: string;
  sellerChosen?: boolean;
  saleOrigin: TelegramAdSaleOrigin;
  financeSkipped?: boolean;
  /** «Оплата будет позже»: the price stays, the payment is recorded another time. */
  paymentLater?: boolean;
  /** The placement mode to restore when switching back from leads. */
  placementPaymentLater?: boolean;
  /** The currency of the account of a sale paid later: its sums stay in it while the account is not loaded, closed or hidden. */
  accountCurrency?: string;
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
    // Left out when there is none, as the window writes it: otherwise opening a draft would save it again.
    clientLink: draft.clientLink ?? undefined,
    externalSale: draft.externalSale === true,
    externalChannelOwner: draft.externalChannelOwner ?? "",
    externalAmount: draft.externalAmount ?? "",
    advertiserTelegram: draft.advertiserTelegram ?? "",
    advertiserContact: draft.advertiserContact ?? "",
    selectedAdvertiserId: draft.selectedAdvertiserId ?? null,
    assignedMemberId: draft.assignedMemberId ?? "",
    saleOrigin: draft.saleOrigin ?? "DIRECT",
    financeSkipped: draft.financeSkipped ?? false,
    paymentLater: draft.paymentLater === true && (draft.leads === true || !draft.financeSkipped),
    placementPaymentLater: draft.placementPaymentLater === true ? true : undefined,
    accountCurrency: typeof draft.accountCurrency === "string" ? draft.accountCurrency : undefined,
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

/**
 * A half-typed time comes back as the default one, and then nobody has chosen it. A draft older than the mark
 * stays without it, see `isTimeUnconfirmed`: opening a draft must not rewrite it.
 */
function restoredTime({ time }: SalePlacementDraft): Partial<SalePlacementDraft> {
  const valid = normalizeDraftTime(time);
  return valid ? { time: valid } : { time: "12:00", autoTime: { time: "12:00", free: false } };
}

function normalizeDraftTime(value: string | null | undefined) {
  const match = String(value ?? "").match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Equal for equal values, whatever the order of their fields; an empty field is the same as none. */
const stable = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).filter(([, field]) => field != null).sort(([a], [b]) => a.localeCompare(b)))
      : item);

/**
 * What the seller answered. The rest is counted by the window itself and makes no draft: the figures of the price
 * list, a total that follows them, a format that came after the window opened, a suggested day and a time that nobody chose.
 */
function answers(draft: AdSaleModalDraft) {
  const dayOpen = draft.dayChosen === false, oneTotal = draft.networkPricingMode === "total";
  return {
    ...draft,
    savedDraftId: null,
    clientLink: draft.clientLink?.auto ? null : chosenLink(draft.clientLink),
    // It follows the account.
    accountCurrency: null,
    ...(dayOpen ? { placementDates: null, placementDateRange: null } : {}),
    ...(draft.priceTyped === false ? { networkTotalPrice: null } : {}),
    placements: draft.placements.map((item) => ({
      ...item,
      expectedViews: null, targetCpm: null, recommendedPrice: null, minimumPrice: null, quotedCurrency: null,
      warnings: null, conflict: null, autoTime: null,
      autoProductId: null,
      ...(!item.productId || item.autoProductId === item.productId ? { productId: null, pricingMode: null } : {}),
      ...(isTimeOpen(item) ? { time: null } : {}),
      ...(dayOpen ? { key: null, date: null } : {}),
      // A share of the total, or the price of the list.
      ...(oneTotal || !item.agreedPriceManuallyEdited ? { agreedPrice: null, agreedPriceManuallyEdited: null } : {}),
    })),
  };
}

/** Whether the form holds a sale worth keeping. With `initialValue`, the form as the window opened it: whether the seller changed an answer since. */
export function hasMeaningfulAdSaleDraft(
  draft: AdSaleModalDraft,
  initialValue?: AdSaleModalDraft | null,
) {
  if (initialValue)
    return stable(answers(draft)) !== stable(answers(initialValue));
  return Boolean(
    // A seller picked by hand is an answer, even with nothing else filled in.
    draft.sellerChosen ||
    draft.externalChannelOwner?.trim() || draft.externalAmount ||
    draft.advertiserContact.trim() ||
    draft.selectedNetworkId ||
    draft.selectedChannelIds.length ||
    draft.placements.length,
  );
}

/** The drafts kept on the server, as rows of the draft list. */
export function savedSaleDraftRows(saved: TelegramAdSaleDraft[]): WorkspaceFormDraft<AdSaleModalDraft>[] {
  return saved.flatMap((draft) => {
    const form = normalizeAdSaleModalDraft(draft.payload);
    // The row's own id is what the server knows it by; the payload may still name a draft that was deleted before this one was saved.
    return form ? [{ id: draft.id, createdAt: draft.createdAt, updatedAt: draft.updatedAt, schemaVersion: 1, form: { ...form, savedDraftId: draft.id }, preview: { title: draft.title ?? undefined } }] : [];
  });
}

/**
 * One row per draft. A draft continued or saved here keeps the id of its saved copy; of the two the local one is
 * shown, with what was typed after the last save. Drafts with different ids stay apart, however alike they are.
 */
export function saleDraftRows<T extends { id: string }>(local: T[], saved: T[]) {
  return [...local, ...saved.filter(({ id }) => local.every((draft) => draft.id !== id))];
}
