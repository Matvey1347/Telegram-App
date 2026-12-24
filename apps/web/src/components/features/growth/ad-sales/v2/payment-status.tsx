import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { NativeMoney } from "@/components/ui/native-money";
import { StatusPill } from "@/components/ui/v2/primitives";
import { paymentLabel } from "../ad-sales-sales-tab";
import { isUnpaidLeadsDeal } from "../pay-leads-model";

const PAYMENT_RU: Record<string, string> = {
  Free: "бесплатно", "Not paid": "не оплачено", "Partially received": "получено частично", "Money received": "получено",
};

/** The payment pill of the v2 list row and deal card header. */
export function PaymentStatus({ sale, ru }: { sale: TelegramAdSaleListItem; ru: boolean }) {
  if (sale.status === "CANCELLED") return <StatusPill value={ru ? "отменена" : "Cancelled"} />;
  if (isUnpaidLeadsDeal(sale)) {
    return <>
      <StatusPill tone="waiting" value={ru ? "заявки не оплачены" : "Not paid"} />
      {Number(sale.totalPaidAmount || 0) > 0 && <span data-testid="leads-outstanding" className="block text-[13px]">
        <NativeMoney amount={sale.outstandingAmount} currency={sale.settlementCurrency} displayMode="code" />
      </span>}
    </>;
  }
  if (sale.financeSkipped && sale.dealKind === "LEADS") return <StatusPill value="—" />;
  const stored = paymentLabel(sale);
  // One recorded payment closes a regular deal; only leads are paid in parts.
  const label = stored === "Partially received" && sale.dealKind !== "LEADS" ? "Money received" : stored;
  const shown = label === "Money received" ? "Received" : label;
  return <StatusPill tone={label === "Money received" || label === "Free" ? "paid" : "waiting"} value={ru ? PAYMENT_RU[label] : shown} />;
}
