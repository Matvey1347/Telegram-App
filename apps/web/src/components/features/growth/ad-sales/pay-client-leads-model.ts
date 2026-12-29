import { splitLeadsPayment, type TelegramAdSaleListItem } from "@telegram-system/shared";
import type { UiText } from "@/i18n/ui-text";
import { adSaleClientLabel, advertiserAvatarUrl } from "./ad-sales-sales-tab";

/** A ticked deal: the two inputs, and how much had been received for it when it was ticked. The server refuses
 *  a deal that has received more since, so the same money is never recorded as an extra payment. */
export type PayLine = { price: string; count: string; paidAmount: number };
export type PayMode = "count" | "total";

export const paidAmountOf = (sale: TelegramAdSaleListItem) => Number(sale.totalPaidAmount || 0);
export const paidBefore = (sale: TelegramAdSaleListItem) => paidAmountOf(sale) > 0;
/** Deals without a CRM client are grouped by the name written in them. */
export const clientKeyOf = (sale: TelegramAdSaleListItem) => sale.advertiserId ?? `name:${adSaleClientLabel(sale)}`;

/** Clients with leads deals; those who still have something to pay come first. */
export function payingClients(sales: TelegramAdSaleListItem[], tx?: UiText) {
  const clients = new Map<string, { key: string; id: string | null; name: string; photo: string | null; unpaid: number }>();
  for (const sale of sales) {
    const key = clientKeyOf(sale);
    const client = clients.get(key) ?? { key, id: sale.advertiserId ?? null, name: adSaleClientLabel(sale, tx), photo: advertiserAvatarUrl(sale), unpaid: 0 };
    if (!paidBefore(sale)) client.unpaid += 1;
    clients.set(key, client);
  }
  return [...clients.values()].sort((a, b) => Number(b.unpaid > 0) - Number(a.unpaid > 0) || a.name.localeCompare(b.name));
}

/** The price and count agreed in the deal; for a paid deal the new count is not known yet. */
export const agreedLine = (sale: TelegramAdSaleListItem): PayLine => ({
  price: sale.leadUnitPrice ? String(Number(sale.leadUnitPrice)) : "",
  count: sale.leadCount && !paidBefore(sale) ? String(sale.leadCount) : "",
  paidAmount: paidAmountOf(sale),
});

function moneyCents(value: string) {
  const amount = Number(value.trim().replace(",", ".")), cents = Math.round(amount * 100);
  return value.trim() && Number.isSafeInteger(cents) && cents > 0 && cents / 100 === amount ? cents : null;
}

/** Distribute a shared whole count without assigning a silent zero to any selected deal. */
export function splitClientLeadCount(deals: TelegramAdSaleListItem[], rawCount: string, price: string) {
  const count = Number(rawCount), cents = moneyCents(price);
  if (!deals.length || !Number.isInteger(count) || count < deals.length || count > 2147483647 ||
      cents === null || !Number.isSafeInteger(cents * count)) return null;
  const base = Math.floor(count / deals.length), remainder = count % deals.length;
  return deals.map((sale, index) => ({ saleId: sale.id, count: base + (index < remainder ? 1 : 0), unitPrice: cents / 100 }));
}

export const MAX_PAID_DEALS = 100;

/** Amount of every ticked deal and the request body; `sales` is null while an answer is missing or wrong. */
export function payClientLeads(deals: TelegramAdSaleListItem[], lines: Record<string, PayLine>, mode: PayMode, total: string) {
  const chosen = deals.filter(sale => lines[sale.id]);
  const none = { chosen, amounts: {} as Record<string, number>, totalCents: 0, sales: null };
  if (mode === "total") {
    const cents = moneyCents(total);
    if (cents === null || !chosen.length || cents < chosen.length) return none;
    // The parts on the screen are sent along: the server counts its own and refuses to record other ones.
    const amounts = splitLeadsPayment(cents / 100, chosen);
    return { chosen, amounts, totalCents: cents, sales: chosen.length > MAX_PAID_DEALS ? null
      : chosen.map(sale => ({ saleId: sale.id, amount: amounts[sale.id], paidAmount: lines[sale.id].paidAmount })) };
  }
  const amounts: Record<string, number> = {}, sales: { saleId: string; count: number; unitPrice: number; paidAmount: number }[] = [];
  let totalCents = 0;
  for (const sale of chosen) {
    const { price, count: raw } = lines[sale.id], cents = moneyCents(price), count = Number(raw);
    if (cents === null || !Number.isInteger(count) || count < 1 || count > 2147483647 || !Number.isSafeInteger(cents * count)) continue;
    amounts[sale.id] = cents * count / 100;
    totalCents += cents * count;
    sales.push({ saleId: sale.id, count, unitPrice: cents / 100, paidAmount: lines[sale.id].paidAmount });
  }
  const complete = chosen.length > 0 && sales.length === chosen.length && chosen.length <= MAX_PAID_DEALS;
  return { chosen, amounts, totalCents, sales: complete ? sales : null };
}
