import { useEffect, type RefObject } from "react";
import { toNumber } from "@/lib/features/growth/telegram-ad-sales";
import type { AdSaleModalDraft } from "../../ad-sale-modal-draft";
import type { NewSale } from "./shared";

/** The price list total as it is offered: whole hryvnias, other currencies to the cent. */
export function listTotal(sum: number, currency: string) {
  const exact = Math.round(sum * 100) / 100, whole = Math.floor(exact);
  return String(currency === "UAH" && whole > 0 ? whole : exact);
}

/** Whether the total of a draft was typed by hand: it differs from what the price list gave for it. */
export function isTypedTotal({ networkTotalPrice: total, placements }: AdSaleModalDraft) {
  const sum = placements.reduce((result, item) => result + toNumber(item.recommendedPrice), 0);
  return total !== "" && ![listTotal(sum, "UAH"), listTotal(sum, "")].includes(total);
}

/** Keeps the total equal to the price list for the chosen channels and formats until it is typed by hand. */
export function useListPrice({ sale, priceTouchedRef, enabled }: { sale: NewSale; priceTouchedRef: RefObject<boolean>; enabled: boolean }) {
  const { mode, totalPrice, recommendedTotal, setTotalPrice } = sale.networkPricing;
  const total = recommendedTotal > 0 ? listTotal(recommendedTotal, sale.paymentCurrency) : "";
  useEffect(() => {
    if (enabled && mode === "total" && !priceTouchedRef.current && totalPrice !== total) setTotalPrice(total);
  });
}
