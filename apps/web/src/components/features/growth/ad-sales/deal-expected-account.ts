import type { UseQueryResult } from "@tanstack/react-query";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account } from "@/lib/api";

export type ExpectedAccount = { value: string | null; onChange: (accountId: string | null) => void };

/** The accounts a payment of this deal may be recorded on now: active ones in the deal currency. */
export const paymentAccounts = (sale: Pick<TelegramAdSale, "settlementCurrency">, accounts: Account[]) =>
  accounts.filter((account) => account.isActive && account.currency === sale.settlementCurrency);

/** One that was archived, deleted, is in another currency or is hidden from this member is not offered, and the deal is fine without it. */
export const usableExpectedAccount = (sale: Pick<TelegramAdSale, "settlementCurrency">, accounts: Account[], id: string | null | undefined) =>
  paymentAccounts(sale, accounts).find((account) => account.id === id);

const ACCOUNTS_WAIT_MS = 10_000;

/** The list as it is, or the one that is still coming. One that cannot be read, or not soon, is empty: a sale does not wait for a hint. */
export function accountsLoader({ data, isError, refetch }: Pick<UseQueryResult<Account[]>, "data" | "isError" | "refetch">) {
  return async (): Promise<Account[]> => {
    if (data || isError) return data ?? [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<Account[]>((resolve) => { timer = setTimeout(() => resolve([]), ACCOUNTS_WAIT_MS); });
    // It joins the request that is already on its way.
    const coming = refetch({ cancelRefetch: false }).then((answer) => answer.data ?? []);
    return Promise.race([coming, late]).finally(() => clearTimeout(timer));
  };
}
