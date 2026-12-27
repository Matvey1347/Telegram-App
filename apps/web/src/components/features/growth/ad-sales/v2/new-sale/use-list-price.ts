import { useEffect } from "react";
import type { NewSale } from "./shared";

/** The price list total as it is offered: whole hryvnias, other currencies to the cent. A total below one hryvnia keeps its kopecks: 0 is not a price. */
export function listTotal(sum: number, currency: string) {
  const exact = Math.round(sum * 100) / 100, whole = Math.floor(exact);
  return String(currency === "UAH" && whole > 0 ? whole : exact);
}

/** Keeps the total equal to the price list for the chosen channels and formats until it is typed or erased by hand. */
export function useListPrice({ sale, enabled }: { sale: NewSale; enabled: boolean }) {
  const { mode, typed, totalPrice, recommendedTotal, suggestTotal } = sale.networkPricing;
  const total = recommendedTotal > 0 ? listTotal(recommendedTotal, sale.paymentCurrency) : "";
  useEffect(() => {
    if (enabled && mode === "total" && !typed && totalPrice !== total) suggestTotal(total);
  });
}
