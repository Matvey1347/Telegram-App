import type { TelegramAdSale } from "@telegram-system/shared";

/** Detect changes to a deal or its placements and payments during editing. */
export function saleRevision(sale: TelegramAdSale) {
  return JSON.stringify([
    sale.updatedAt,
    sale.placements.map(({ id, updatedAt, status }) => [id, updatedAt, status]),
    (sale.payments ?? []).map(({ id, updatedAt, status }) => [id, updatedAt, status]),
  ]);
}
