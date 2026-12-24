"use client";

import type { TelegramAdSaleReturnType } from "@telegram-system/shared";
import { CircleHelp, ThumbsDown, ThumbsUp } from "lucide-react";

const returnTypes = {
  UNSPECIFIED: { label: "Не указано", icon: CircleHelp, color: "text-neutral-400" },
  GOOD: { label: "Хорошая отдача", icon: ThumbsUp, color: "text-emerald-400" },
  POOR: { label: "Плохая отдача", icon: ThumbsDown, color: "text-rose-400" },
} satisfies Record<TelegramAdSaleReturnType, { label: string; icon: typeof CircleHelp; color: string }>;

/** The return type is not filled in anywhere yet: an unspecified one is not shown (stored data is untouched). */
export function AdSaleReturnBadge({ type }: { type: TelegramAdSaleReturnType }) {
  if (type === "UNSPECIFIED") return null;
  const { label, icon: Icon, color } = returnTypes[type];
  return (
    <span className={`mt-1 inline-flex items-center gap-1.5 text-xs ${color}`} title="Отдача последней сделки">
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}
