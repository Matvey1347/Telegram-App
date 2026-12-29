import { isAxiosError } from "axios";

export function isFinanceImportInProgress(error: unknown) {
  return isAxiosError<{ code?: string }>(error) &&
    error.response?.data?.code === "FINANCE_IMPORT_IN_PROGRESS";
}
