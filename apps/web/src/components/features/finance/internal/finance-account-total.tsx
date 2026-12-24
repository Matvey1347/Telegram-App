import { useQuery } from "@tanstack/react-query";
import { accountsApi } from "@/lib/api";
import { accountKeys } from "@/lib/query-keys";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { AccountScope } from "./account-groups";

/** Total balance of a scope, per currency when a rate is missing. */
export function useFinanceAccountTotal(scope: AccountScope) {
  const currency = useFinanceValuationCurrency();
  const total = useQuery({
    queryKey: accountKeys.balanceTotal(scope, currency),
    queryFn: () => accountsApi.balances({ scope, displayCurrency: currency }),
    enabled: Boolean(currency),
  });
  const amounts = total.data?.length
    ? total.data.map(({ currency, balance, rateUnavailable }) => ({ currency, amount: String(balance), rateUnavailable }))
    : [{ amount: "0", currency: currency ?? "" }];
  return { currency, total, amounts };
}

export function FinanceAccountTotal({ scope }: { scope: AccountScope }) {
  const i18n = useOptionalI18n();
  const { currency, total, amounts } = useFinanceAccountTotal(scope);
  if (!currency) return null;
  const label = i18n?.locale === "ru" ? "Всего" : "Total";
  const unavailable = i18n?.locale === "ru" ? "Итог недоступен" : "Total unavailable";
  return (
    <div className="flex min-h-9 items-center gap-2 rounded-lg border border-neutral-800 px-2.5 text-sm tabular-nums">
      <span className="text-neutral-400">{label}</span>
      <output aria-label={label} aria-busy={total.isPending} title={total.isError ? unavailable : undefined} className="font-semibold text-white">
        {total.data ? <DisplayMoneyAmounts amounts={amounts} compact={false} /> : "—"}
      </output>
    </div>
  );
}
