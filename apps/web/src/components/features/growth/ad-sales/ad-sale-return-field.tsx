"use client";

import type { TelegramAdSaleReturnType } from "@telegram-system/shared";
import { CircleHelp, ThumbsDown, ThumbsUp } from "lucide-react";
import { useUiText } from "@/i18n/ui-text";

const returnTypes = {
  UNSPECIFIED: { label: "Not specified", icon: CircleHelp, color: "text-neutral-400" },
  GOOD: { label: "Good return", icon: ThumbsUp, color: "text-emerald-400" },
  POOR: { label: "Poor return", icon: ThumbsDown, color: "text-rose-400" },
} satisfies Record<TelegramAdSaleReturnType, { label: string; icon: typeof CircleHelp; color: string }>;

/** The return type is not filled in anywhere yet: an unspecified one is not shown (stored data is untouched). */
export function AdSaleReturnBadge({ type }: { type: TelegramAdSaleReturnType }) {
  const tx = useUiText();
  if (type === "UNSPECIFIED") return null;
  const { label, icon: Icon, color } = returnTypes[type];
  return (
    <span className={`mt-1 inline-flex items-center gap-1.5 text-xs ${color}`} title={tx("Return of the last deal")}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {tx(label)}
    </span>
  );
}
