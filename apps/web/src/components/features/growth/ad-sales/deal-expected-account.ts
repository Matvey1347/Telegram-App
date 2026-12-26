import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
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

/** An account that a draft names and nobody has seen: in which currency the sum was typed is not known. */
export type UnknownAccount = { id: string; state: "loading" | "failed" };

/** It is loading until the list has come, was refused or took too long. A list that comes even later still tells the currency. */
export function useUnknownAccount(id: string, load?: () => Promise<Account[]>): UnknownAccount | null {
  const [asked, setAsked] = useState("");
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; });
  useEffect(() => {
    if (!id) return;
    let left = false;
    const settle = () => { if (!left) setAsked(id); };
    void (loadRef.current?.() ?? Promise.resolve()).then(settle, settle);
    return () => { left = true; setAsked(""); };
  }, [id]);
  return id ? { id, state: asked === id ? "failed" : "loading" } : null;
}

export const unknownAccountText = ({ state }: UnknownAccount) =>
  state === "loading" ? "newSale.problem.accountsLoading" as const : "newSale.problem.accountUnknown" as const;
