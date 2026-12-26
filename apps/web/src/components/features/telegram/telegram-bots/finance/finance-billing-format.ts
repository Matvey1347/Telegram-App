import { formatMinorMoney } from "@/lib/features/finance/money";
export function formatBillingMoney(
  amountMinor: number,
  currency: string | null | undefined,
) {
  return currency ? formatMinorMoney(amountMinor, currency) : "—";
}
export function formatBillingDate(value: string | null | undefined, locale?: string) {
  return value ? formatDate(value, locale) : "—";
}
export function toMinorUnits(value: string) {
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : null;
}
import { formatDate } from "@/lib/date-format";

export function formatAiCost(micros: number | null) {
  if (micros == null) return "—";
  if (!micros) return "$0";
  if (micros < 10) return "<$0.00001";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: micros < 10_000 ? 4 : 2,
    maximumFractionDigits: 4,
  }).format(micros / 1_000_000);
}
