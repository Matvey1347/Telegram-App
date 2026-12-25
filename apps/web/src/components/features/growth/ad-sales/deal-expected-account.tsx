"use client";

import type { TelegramAdSale } from "@telegram-system/shared";
import { CustomSelect, FormField } from "@/components/ui/primitives";
import type { Account } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { currencyLabel } from "@/lib/features/finance/currency-label";

export type ExpectedAccount = { value: string | null; onChange: (accountId: string | null) => void };

/** The account a payment may be recorded on now: an active one in the deal currency. One that was archived,
 *  deleted or is in another currency is not offered, and the deal is fine without it. */
export function usableExpectedAccount(sale: Pick<TelegramAdSale, "settlementCurrency">, accounts: Account[], id: string | null | undefined) {
  return accounts.find((account) => account.id === id && account.isActive && account.currency === sale.settlementCurrency);
}

/** «Оплата будет позже»: where the money of an unpaid deal is expected. Saved with the deal, never a payment. */
export function DealExpectedAccount({ sale, accounts, value, onChange }: ExpectedAccount & { sale: TelegramAdSale; accounts: Account[] }) {
  const chosen = usableExpectedAccount(sale, accounts, value);
  const options = [
    { value: "", label: "Not chosen" },
    ...accounts.filter((account) => account.isActive && account.currency === sale.settlementCurrency).map((account) => ({
      value: account.id, label: `${accountDisplayName(account)} (${currencyLabel(account.currency)})`,
      iconPresentation: account.iconPresentation ?? undefined, iconFallback: account.name,
    })),
  ];
  return (
    <FormField label="Payment later: expected account">
      <CustomSelect ariaLabel="Payment later: expected account" value={chosen?.id ?? ""} options={options} onChange={(id) => onChange(id || null)} />
    </FormField>
  );
}
