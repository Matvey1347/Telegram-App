import { sumMoneyAmounts, toNumber } from "@/lib/features/growth/telegram-ad-sales";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { isUnpaidLeadsDeal } from "../pay-leads-model";

/**
 * What a deal still waits for. One recorded payment closes a regular deal, whatever its sum;
 * only a deal paid per lead is paid in parts. The server settles a deal by the same rule.
 */
export function outstandingAmount({ leads, total, received }: { leads: boolean; total: number; received: number }) {
  return leads || !(received > 0) ? Math.max(0, sumMoneyAmounts([total, -received])) : 0;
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
  const received = freeDeal ? 0 : sumMoneyAmounts(payments.map((payment) => payment.amount));
  // A new leads deal is marked as having no money until its leads are counted and paid.
  const free = Boolean(freeDeal) || !leads && Boolean(sale.financeSkipped) && !(received > 0);
  const outstanding = outstandingAmount({ leads, total, received });
  const owed = !free && sale.status !== "CANCELLED" && (leads
    ? isUnpaidLeadsDeal({ dealKind: "LEADS", status: sale.status, totalPaidAmount: String(received), outstandingAmount: String(outstanding) })
    : outstanding > 0);
  return { leads, total, received, outstanding, free, owed, repriced: total !== stored };
}
export type DealFigures = ReturnType<typeof dealFigures>;
