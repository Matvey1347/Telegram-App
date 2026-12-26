import { useQuery } from "@tanstack/react-query";
import { accountsApi } from "@/lib/api";
import { accountKeys } from "@/lib/query-keys";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { AccountScope } from "./account-groups";

export function useAccountTotal(scope: AccountScope, ratePolicy?: "refresh") {
  const currency = useFinanceValuationCurrency();
  const i18n = useOptionalI18n();
  const total = useQuery({
    queryKey: accountKeys.balanceTotal(scope, currency, ratePolicy),
    queryFn: () => accountsApi.balances({ scope, displayCurrency: currency, ratePolicy }),
    enabled: Boolean(currency),
  });
  const amounts = total.data?.length
    ? total.data.map(({ currency, balance, rateUnavailable }) => ({ currency, amount: String(balance), rateUnavailable }))
    : [{ amount: "0", currency: currency ?? "" }];
  const label = i18n?.locale === "ru" ? "Всего" : "Total";
  const unavailable = i18n?.locale === "ru" ? "Итог недоступен" : "Total unavailable";
  return { currency, total, amounts, label, unavailable };
}

export function FinanceAccountTotal({ scope }: { scope: AccountScope }) {
  const { currency, total, amounts, label, unavailable } = useAccountTotal(scope);
  if (!currency) return null;
  return (
    <div className="flex min-h-9 items-center gap-2 rounded-lg border border-neutral-800 px-2.5 text-sm tabular-nums">
      <span className="text-neutral-400">{label}</span>
      <output aria-label={label} aria-busy={total.isPending} title={total.isError ? unavailable : undefined} className="font-semibold text-white">
        {total.data ? <DisplayMoneyAmounts amounts={amounts} compact={false} /> : "—"}
      </output>
    </div>
  );
}
