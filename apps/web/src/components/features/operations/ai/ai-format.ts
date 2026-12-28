import type { AiUsageTotals } from "@telegram-system/shared";
import { currentUiCopy } from "@/lib/ui-i18n";
/** Decimal formatting without IEEE-754 rounding or financial arithmetic. */
export function aiMoney(value: string | null): string {
  if (value === null) return currentUiCopy().unknown;
  const [whole, fraction = ""] = value.split(".");
  const decimals = fraction.replace(/0+$/, "");
  return `$${whole}${decimals ? `.${decimals}` : ""}`;
}
/** Rounded to cents for reading; exact values stay in the ledger. */
export function aiDisplayMoney(value: string | null): string {
  if (value === null) return currentUiCopy().unknown;
  const [whole, fraction = ""] = value.split(".");
  const cents =
    BigInt(whole) * BigInt(100) +
    BigInt(fraction.slice(0, 2).padEnd(2, "0")) +
    (fraction[2] >= "5" ? BigInt(1) : BigInt(0));
  if (cents === BigInt(0) && /[1-9]/.test(value)) return "<$0.01";
  return aiMoney(
    `${cents / BigInt(100)}.${String(cents % BigInt(100)).padStart(2, "0")}`,
  );
}
export function aiCost(
  totals: Pick<
    AiUsageTotals,
    "knownCost" | "unpricedRequests" | "unknownUsageRequests"
  >,
  unknownLabel = "unknown",
) {
  return `${aiDisplayMoney(totals.knownCost)}${totals.unpricedRequests || totals.unknownUsageRequests ? ` + ${unknownLabel}` : ""}`;
}
export function aiNumber(value: string | number) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
export function aiPermissions(access?: {
  isOwner: boolean;
  permissionKeys: readonly string[];
}) {
  return {
    view:
      !!access?.isOwner ||
      !!access?.permissionKeys.includes("operations.viewAiUsage"),
    manage:
      !!access?.isOwner ||
      !!access?.permissionKeys.includes("operations.manageAi"),
  };
}
