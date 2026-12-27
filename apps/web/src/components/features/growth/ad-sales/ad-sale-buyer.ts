import type { TelegramAdSale } from "@telegram-system/shared";
import { DIRECT_SALE_NAME } from "./ad-sale-client-name";
import { adSaleClientLabel } from "./ad-sales-sales-tab";

/** The name the deal shows for its client. A sale without a client is stored as "Direct sale"; that is not one to show. */
export function storedClientName(sale: TelegramAdSale) {
  // A sale is a list item with richer relations; the label reads only the shared fields.
  const name = adSaleClientLabel(sale as unknown as Parameters<typeof adSaleClientLabel>[0]);
  return !sale.advertiserId && name === DIRECT_SALE_NAME ? "" : name;
}

/**
 * The client as the edit field opens with it; anything else in the field is a change to save.
 * The v2 field also shows a name written in the deal without a client record, the classic one leaves it empty.
 */
export function savedBuyer(sale: TelegramAdSale, v2: boolean) {
  if (!sale.advertiserId) return v2 ? storedClientName(sale) : "";
  return sale.advertiserTelegramSnapshot ?? sale.advertiserTelegram ?? sale.advertiserContact ??
    sale.advertiserNameSnapshot ?? sale.advertiserName ?? "";
}
