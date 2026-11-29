"use client";

import type { TelegramAdSaleReturnType } from "@telegram-system/shared";
import { CircleHelp, MessageSquareText, ThumbsDown, ThumbsUp } from "lucide-react";
import { CustomSelect, FormField } from "@/components/ui/primitives";

const returnTypes = {
  UNSPECIFIED: { label: "Не указано", icon: CircleHelp, color: "text-neutral-400" },
  GOOD: { label: "Хорошая отдача", icon: ThumbsUp, color: "text-emerald-400" },
  POOR: { label: "Плохая отдача", icon: ThumbsDown, color: "text-rose-400" },
} satisfies Record<TelegramAdSaleReturnType, { label: string; icon: typeof CircleHelp; color: string }>;

export function AdSaleReturnBadge({ type }: { type: TelegramAdSaleReturnType }) {
  const { label, icon: Icon, color } = returnTypes[type];
  return (
    <span className={`mt-1 inline-flex items-center gap-1.5 text-xs ${color}`} title="Отдача последней сделки">
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}

export function AdSaleReturnField({ type, comment, onType, onComment }: {
  type: TelegramAdSaleReturnType;
  comment: string;
  onType: (type: TelegramAdSaleReturnType) => void;
  onComment: (comment: string) => void;
}) {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <FormField label="Тип отдачи">
        <CustomSelect
          ariaLabel="Тип отдачи"
          value={type}
          searchable={false}
          onChange={(value) => onType(value as TelegramAdSaleReturnType)}
          options={Object.entries(returnTypes).map(([value, { label, icon: Icon, color }]) => ({
            value, label, icon: <Icon className={`h-4 w-4 ${color}`} />,
          }))}
        />
      </FormField>
      <FormField label="Комментарий об отдаче">
        <div className="relative">
          <MessageSquareText aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-neutral-400" />
          <input
            aria-label="Комментарий об отдаче"
            className="w-full rounded-lg border border-neutral-700 bg-neutral-900 py-2.5 pl-9 pr-3 text-sm"
            maxLength={2000}
            value={comment}
            onChange={(event) => onComment(event.target.value)}
          />
        </div>
      </FormField>
    </div>
  );
}
