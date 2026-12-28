import type { TelegramAdSale } from "@telegram-system/shared";
import { sumMoneyAmounts, toNumber } from "@/lib/features/growth/telegram-ad-sales";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { isUnpaidLeadsDeal } from "../pay-leads-model";

type Paid = { amount: string; currency: string };

/** The money that came, in the deal's own currency, and apart from it old payments in others: they are never added up as if they were the same. */
export function receivedMoney(payments: Paid[], currency: string) {
  const sum = (code: string) => sumMoneyAmounts(payments.filter((payment) => payment.currency === code).map((payment) => payment.amount));
  const others = [...new Set(payments.map((payment) => payment.currency))].filter((code) => code !== currency);
  return { received: sum(currency), foreign: others.map((code) => ({ amount: sum(code), currency: code })).filter((money) => money.amount > 0) };
}

/** What payments brought to one placement, by currency. */
export function placementMoney(sale: Pick<TelegramAdSale, "payments">, placement: { id: string; currency: string }) {
  return receivedMoney((sale.payments ?? []).filter((payment) => payment.status !== "VOIDED").flatMap((payment) => (payment.allocations ?? [])
    .filter((allocation) => allocation.telegramAdSalePlacementId === placement.id).map(({ amount }) => ({ amount, currency: payment.currency }))), placement.currency);
}

/**
 * What a deal still waits for. One recorded payment closes a regular deal, whatever its sum;
 * only a deal paid per lead is paid in parts. The server settles a deal by the same rule.
 * Money in another currency is never converted, so what a leads deal lacks after it is unknown: null.
 */
export function outstandingAmount({ leads, total, received, foreign = [] }: { leads: boolean; total: number; received: number; foreign?: unknown[] }) {
  if (leads && foreign.length) return null;
  return leads || !(received > 0 || foreign.length) ? Math.max(0, sumMoneyAmounts([total, -received])) : 0;
}

/** The money of the deal as «Save» would store it: typed prices, payments, leads and «free» included. */
export function dealFigures({ sale, drafts, payments, freeDeal, leadFields, pricingTotal }: Pick<DealOverviewProps,
  "sale" | "drafts" | "payments" | "freeDeal" | "leadFields" | "pricingTotal">) {
  const leads = Boolean(leadFields);
  const stored = toNumber(sale.totalAgreedAmount);
  // A deal with other people's channels keeps its own sum, which the prices of placements do not change.
  const fromPrices = sumMoneyAmounts(sale.placements.map((placement) => placement.agreedPrice)) === stored;
  const total = freeDeal ? 0 : pricingTotal !== null ? toNumber(pricingTotal)
    : fromPrices ? sumMoneyAmounts(drafts.map((draft) => draft.agreedPrice)) : stored;
  const { received, foreign } = receivedMoney(freeDeal ? [] : payments, sale.settlementCurrency);
  // A new leads deal is marked as having no money until its leads are counted and paid.
  const free = Boolean(freeDeal) || !leads && Boolean(sale.financeSkipped) && !(received > 0) && !foreign.length;
  const outstanding = outstandingAmount({ leads, total, received, foreign });
  // An unknown rest is not called a debt; one more payment can still be recorded on the payment step.
  const owed = !free && sale.status !== "CANCELLED" && outstanding !== null && (leads
    ? isUnpaidLeadsDeal({ dealKind: "LEADS", status: sale.status, totalPaidAmount: String(received), outstandingAmount: String(outstanding) })
    : outstanding > 0);
  return { leads, total, received, foreign, outstanding, free, owed, repriced: total !== stored };
}
export type DealFigures = ReturnType<typeof dealFigures>;
