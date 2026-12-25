import type { TelegramAdSale } from "@telegram-system/shared";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { formatDate } from "@/lib/date-format";
import { toNumber } from "@/lib/features/growth/telegram-ad-sales";
import type { PaymentDraft } from "./ad-sales-sale-detail-editors";
import { kept, sum, text } from "@/lib/features/growth/payment-money";
import { useUiText } from "@/i18n/ui-text";

export function PaymentAllocationEditor({ payment, sale, channelTitles, onChange }: {
  payment: PaymentDraft;
  sale: TelegramAdSale;
  channelTitles: Map<string, string>;
  onChange: (allocations: NonNullable<PaymentDraft["allocations"]>) => void;
}) {
  const tx = useUiText();
  const allocations = payment.allocations ?? [];
  const original = sale.payments?.find((item) => item.id === payment.id);
  // Exact, as the server keeps and sums it: a remainder of any size is shown, never rounded to 0.00.
  const storedShares = new Map((original?.allocations ?? []).map((allocation) => [allocation.telegramAdSalePlacementId, allocation.amount]));
  const amount = kept(original?.amount, payment.amount);
  const allocated = sum(allocations.map((allocation) => kept(storedShares.get(allocation.placementId), allocation.amount)));
  const exceeds = allocated > amount;
  const gap = `${text(exceeds ? allocated - amount : amount - allocated)} ${payment.currency}`;
  const stored = new Map((original?.allocations ?? [])
    .map((allocation) => [allocation.telegramAdSalePlacementId, toNumber(allocation.amount)]));
  const draft = new Map(allocations.map((allocation) => [allocation.placementId, toNumber(allocation.amount)]));
  // Exact values: the money format can hide fractional changes (e.g. fractions of JPY).
  const showChange = (before: number, after: number) => `${before} → ${after} ${payment.currency}`;
  const pendingChanges = sale.placements.filter((placement) => (stored.get(placement.id) ?? 0) !== (draft.get(placement.id) ?? 0));
  return (
    <div className="space-y-2">
    {pendingChanges.length > 0 && (
      <p role="status" className="text-xs text-amber-300">
        {tx("Allocation changes to save:")}{" "}{pendingChanges.map((placement) =>
          `${channelTitles.get(placement.telegramChannelId) ?? tx("Telegram channel")} · ${formatDate(placement.publishedAt ?? placement.scheduledAt, undefined, placement.timezone)}: ${showChange(stored.get(placement.id) ?? 0, draft.get(placement.id) ?? 0)}`,
        ).join("; ")}.
      </p>
    )}
    <details className="rounded-lg border border-neutral-800 p-3 text-sm">
      <summary className="cursor-pointer font-medium">{tx("Revenue allocations ·")}{" "}{allocations.filter((allocation) => toNumber(allocation.amount) > 0).length}{" "}{tx("placements")}</summary>
      <p className="mt-2 text-xs text-neutral-400">{tx("Changing the payment amount adjusts these allocations until you edit them here. Any unallocated cash remains on the account but is not attributed to a placement.")}</p>
      <div className="mt-3 space-y-3">
        {sale.placements.map((placement) => {
          const channel = channelTitles.get(placement.telegramChannelId) ?? tx("Telegram channel");
          const date = formatDate(placement.publishedAt ?? placement.scheduledAt, undefined, placement.timezone);
          return (
            <label key={placement.id} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,120px)]">
              <span className="min-w-0 break-words">{channel} · {date}{placement.currency !== sale.settlementCurrency ? tx(" · Currency mismatch – clear historical allocation before saving") : ""}</span>
              <CurrencyAmountInput
                aria-label={tx("Allocation for {channel} on {date}", { channel, date })}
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
      <p className={`mt-3 text-xs ${exceeds ? "text-rose-300" : "text-neutral-400"}`}>
        {exceeds ? tx("Allocated amount exceeds payment by {gap}.", { gap }) : tx("Unallocated cash: {gap}.", { gap })}
      </p>
    </details>
    </div>
  );
}
