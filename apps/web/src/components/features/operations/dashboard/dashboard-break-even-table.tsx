"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Megaphone,
  Receipt,
  Repeat2,
  RotateCcw,
  Scale,
  UserMinus,
  UserPlus,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { DashboardChannelBreakEven } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { CurrencyAmount } from "@/components/ui/currency-amount";
import { Button, Table } from "@/components/ui/primitives";
import type { SortDirection } from "@/components/ui/sort-control";
import { formatDate } from "@/lib/date-format";
import { useOptionalI18n } from "@/providers/i18n-provider";

type BreakEvenRow = DashboardChannelBreakEven & {
  replacementCount: number | null;
  cost: number | null;
  delta: number | null;
};
type SortColumn = "title" | "adRevenue" | "subscriberLoss" | "mutualPromotionArrivals" | "replacementCount" | "cost" | "delta";
export type BreakEvenSort = { column: SortColumn; direction: SortDirection };

export function DashboardBreakEvenTable({ rows, currency, sort, onSortChange }: {
  rows: BreakEvenRow[];
  currency: string;
  sort: BreakEvenSort | null;
  onSortChange: (sort: BreakEvenSort | null) => void;
}) {
  const locale = useOptionalI18n()?.locale ?? "en";
  const t = (en: string, ru: string) => locale === "ru" ? ru : en;
  const count = (value: number | null) => value?.toLocaleString(locale) ?? "—";
  const money = (amount: number | null, signed = false) => (
    <CurrencyAmount
      displayOnly
      amount={amount}
      currency={currency}
      fallbackCurrency={currency}
      className="whitespace-nowrap tabular-nums"
      signDisplay={signed ? "exceptZero" : undefined}
    />
  );
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const sortedRows = sort ? [...rows].sort((a, b) => {
    const left = a[sort.column];
    const right = b[sort.column];
    if (left == null || right == null) return Number(left == null) - Number(right == null);
    const order = typeof left === "number" && typeof right === "number"
      ? left - right
      : collator.compare(String(left), String(right));
    return sort.direction === "ASC" ? order : -order;
  }) : rows;

  const columns: { key: SortColumn; label: string; icon: LucideIcon; tone?: string }[] = [
    { key: "title", label: t("Channel", "Канал"), icon: Megaphone },
    { key: "adRevenue", label: t("Ad revenue", "Выручка от рекламы"), icon: Wallet, tone: "text-emerald-300" },
    { key: "subscriberLoss", label: t("Subscriber decline", "Снижение подписчиков"), icon: UserMinus, tone: "text-rose-300" },
    { key: "mutualPromotionArrivals", label: t("Cross-promotion arrivals", "Пришли через ВП"), icon: Repeat2, tone: "text-emerald-300" },
    { key: "replacementCount", label: t("To replace", "Нужно восполнить"), icon: UserPlus },
    { key: "cost", label: t("Estimated cost", "Расчётный расход"), icon: Receipt, tone: "text-rose-300" },
    { key: "delta", label: t("Delta", "Разница"), icon: Scale },
  ];

  const changeSort = (column: SortColumn) => onSortChange({
    column,
    direction: sort?.column === column
      ? sort.direction === "ASC" ? "DESC" : "ASC"
      : column === "title" ? "ASC" : "DESC",
  });

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button type="button" variant="secondary" disabled={!sort} onClick={() => onSortChange(null)}>
          <RotateCcw aria-hidden="true" />
          {t("Reset sorting", "Сбросить сортировку")}
        </Button>
      </div>
      <Table>
        <caption className="sr-only">{t("Channel results for the selected period", "Результаты каналов за выбранный период")}</caption>
        <thead>
          <tr className="border-b border-neutral-800 text-neutral-300">
            {columns.map(({ key, label, icon: Icon, tone = "text-neutral-400" }) => {
              const direction = sort?.column === key ? sort.direction : null;
              const Arrow = direction === "ASC" ? ArrowUp : direction === "DESC" ? ArrowDown : ArrowUpDown;
              return (
                <th
                  key={key}
                  scope="col"
                  aria-sort={direction === "ASC" ? "ascending" : direction === "DESC" ? "descending" : undefined}
                  className={`px-3 py-1 font-medium ${key === "title" ? "text-left" : "text-right"}`}
                >
                  <button
                    type="button"
                    className={`inline-flex min-h-9 items-center gap-1.5 rounded px-1 text-left hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-blue-400 ${direction ? "bg-white/5 text-white" : ""}`}
                    onClick={() => changeSort(key)}
                    title={key === "delta" ? t("Ad revenue minus estimated cost", "Выручка минус расчётный расход") : undefined}
                  >
                    <Icon size={15} aria-hidden="true" className={`shrink-0 ${tone}`} />
                    {label}
                    <Arrow size={14} aria-hidden="true" className={`shrink-0 ${direction ? "text-blue-300" : "text-neutral-400"}`} />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row) => (
            <tr key={row.id} className="border-b border-neutral-800 last:border-0 [&>td]:px-3 [&>td]:py-2 [&>td]:text-right [&>td]:tabular-nums">
              <th scope="row" className="max-w-64 whitespace-normal break-words px-3 py-2 text-left font-medium">
                <span className="flex items-center gap-2">
                  <IconAvatar icon={row.avatarPresentation} label={row.title} decorative size="sm" />
                  <span>{row.title}</span>
                </span>
              </th>
              <td className="text-emerald-300">{money(row.adRevenue)}</td>
              <td>
                <span className={row.subscriberLoss ? "text-rose-300" : undefined}>{count(row.subscriberLoss)}</span>
                {row.subscriberChange ? (
                  <span className="block text-xs text-neutral-400" title={`${formatDate(row.subscriberChange.openingAt)} → ${formatDate(row.subscriberChange.closingAt)}`}>
                    {count(row.subscriberChange.opening)} → {count(row.subscriberChange.closing)}
                    {row.subscriberChange.partial && <span className="block">{t("Partial history", "Неполная история")}</span>}
                  </span>
                ) : (
                  <span className="block text-xs text-neutral-400">{t("Insufficient history", "Недостаточно замеров")}</span>
                )}
              </td>
              <td>
                <span className={row.mutualPromotionArrivals ? "text-emerald-300" : undefined}>{count(row.mutualPromotionArrivals)}</span>
                {row.mutualPromotionCoverage === "partial" && (
                  <span className="block text-xs text-neutral-400">{t("Partial history", "Неполная история")}</span>
                )}
              </td>
              <td>{count(row.replacementCount)}</td>
              <td>{money(row.cost)}</td>
              <td className={`bg-white/[0.03] font-semibold ${row.delta == null ? "text-neutral-400" : row.delta > 0 ? "text-emerald-300" : row.delta < 0 ? "text-rose-300" : "text-neutral-200"}`}>
                {money(row.delta, true)}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
