import { isAxiosError } from "axios";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";

export function isFinanceImportInProgress(error: unknown) {
  return isAxiosError<{ code?: string }>(error) &&
    error.response?.data?.code === "FINANCE_IMPORT_IN_PROGRESS";
}

/** The reason of a refused save: an import to wait for, or the caller's own text. */
export function financeSaveErrorText(error: unknown, locale: FinanceLocale, fallback: string) {
  return isFinanceImportInProgress(error)
    ? financeTransactionsCopy(locale).regularPaymentImportInProgress
    : fallback;
}
