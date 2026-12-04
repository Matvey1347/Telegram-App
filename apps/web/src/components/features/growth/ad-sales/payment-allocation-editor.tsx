import type { TelegramAdSale } from "@telegram-system/shared";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { formatFinanceAmount } from "@/lib/features/finance/money";
import { formatDate } from "@/lib/date-format";
import { toNumber } from "@/lib/features/growth/telegram-ad-sales";
import type { PaymentDraft } from "./ad-sales-sale-detail-editors";

export function PaymentAllocationEditor({ payment, sale, channelTitles, onChange }: {
  payment: PaymentDraft;
  sale: TelegramAdSale;
  channelTitles: Map<string, string>;
  onChange: (allocations: NonNullable<PaymentDraft["allocations"]>) => void;
}) {
  const allocations = payment.allocations ?? [];
  const amount = toNumber(payment.amount);
  const remaining = amount - allocations.reduce((sum, allocation) => sum + toNumber(allocation.amount), 0);
  return (
    <details className="rounded-lg border border-neutral-800 p-3 text-sm">
      <summary className="cursor-pointer font-medium">Revenue allocations · {allocations.filter((allocation) => toNumber(allocation.amount) > 0).length} placements</summary>
      <p className="mt-2 text-xs text-neutral-400">Allocation changes are explicit. Any unallocated cash remains on the account but is not attributed to a placement.</p>
      <div className="mt-3 space-y-3">
        {sale.placements.map((placement) => {
          const channel = channelTitles.get(placement.telegramChannelId) ?? "Telegram channel";
          const date = formatDate(placement.publishedAt ?? placement.scheduledAt, undefined, placement.timezone);
          return (
            <label key={placement.id} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,120px)]">
              <span className="min-w-0 break-words">{channel} · {date}{placement.currency !== sale.settlementCurrency ? " · Currency mismatch – clear historical allocation before saving" : ""}</span>
              <CurrencyAmountInput
                aria-label={`Allocation for ${channel} on ${date}`}
                value={allocations.find((allocation) => allocation.placementId === placement.id)?.amount ?? ""}
                currency={payment.currency}
                disabled={(placement.currency !== sale.settlementCurrency || payment.currency !== sale.settlementCurrency) && !allocations.some((allocation) => allocation.placementId === placement.id && toNumber(allocation.amount) > 0)}
                onChange={(event) => onChange([
                  ...allocations.filter((allocation) => allocation.placementId !== placement.id),
                  { placementId: placement.id, amount: event.target.value },
                ])}
              />
            </label>
          );
        })}
      </div>
      <p className={`mt-3 text-xs ${remaining < 0 ? "text-rose-300" : "text-neutral-400"}`}>
        {remaining < 0
          ? `Allocated amount exceeds payment by ${formatFinanceAmount(-remaining, payment.currency)}.`
          : `Unallocated cash: ${formatFinanceAmount(remaining, payment.currency)}.`}
      </p>
    </details>
  );
}
