"use client";

import { useState } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account } from "@/lib/api";
import { useDealText } from "../use-deal-text";
import type { PaymentDraft } from "./ad-sales-sale-detail-editors";

export type DealCurrencyChange = { currency: string; accountId: string };

/** The accounts a recorded payment may move to, and the question before an account of another currency. */
export function useDealCurrencyChange({ sale, accounts, onChangeCurrency, onPayment }: {
  sale: TelegramAdSale;
  accounts: Account[];
  /** Moves the whole deal, with its payment, to the currency of the chosen account. */
  onChangeCurrency?: (payload: DealCurrencyChange) => Promise<void>;
  onPayment: (id: string, patch: Partial<PaymentDraft>) => void;
}) {
  const { t } = useDealText();
  const dealCurrency = sale.settlementCurrency;
  const [pending, setPending] = useState<DealCurrencyChange | null>(null);
  const [changing, setChanging] = useState(false);
  const [changeError, setChangeError] = useState("");
  // Deal-currency accounts first, then the others grouped by currency.
  const editorAccounts = onChangeCurrency
    ? [...accounts].sort((a, b) =>
        Number(b.currency === dealCurrency) - Number(a.currency === dealCurrency) || a.currency.localeCompare(b.currency))
    : accounts.filter((account) => account.currency === dealCurrency);
  const confirmCurrencyChange = async () => {
    if (!pending || !onChangeCurrency) return;
    setChanging(true);
    setChangeError("");
    try {
      await onChangeCurrency(pending);
    } catch (cause) {
      setChangeError(cause instanceof Error ? cause.message : t("dealCard.finance.currencyError"));
    } finally {
      setChanging(false);
    }
  };
  return {
    pending, changing, changeError, editorAccounts, confirmCurrencyChange,
    keepCurrency: () => { setPending(null); setChangeError(""); },
    patchPayment: (id: string, patch: Partial<PaymentDraft>) => {
      // Another currency is never drafted: it is one confirmed change of the whole deal.
      if (patch.accountId && patch.currency && patch.currency !== dealCurrency) {
        setChangeError("");
        setPending({ accountId: patch.accountId, currency: patch.currency });
      } else onPayment(id, patch);
    },
  };
}
