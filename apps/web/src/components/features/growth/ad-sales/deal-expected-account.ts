import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account } from "@/lib/api";

export type ExpectedAccount = { value: string | null; onChange: (accountId: string | null) => void };

/** The accounts a payment of this deal may be recorded on now: active ones in the deal currency. */
export const paymentAccounts = (sale: Pick<TelegramAdSale, "settlementCurrency">, accounts: Account[]) =>
  accounts.filter((account) => account.isActive && account.currency === sale.settlementCurrency);

/** One that was archived, deleted, is in another currency or is hidden from this member is not offered, and the deal is fine without it. */
export const usableExpectedAccount = (sale: Pick<TelegramAdSale, "settlementCurrency">, accounts: Account[], id: string | null | undefined) =>
  paymentAccounts(sale, accounts).find((account) => account.id === id);
