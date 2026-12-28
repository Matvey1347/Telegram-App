"use client";

import type { ComponentProps } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide } from "lucide-react";
import listSorting from "@/i18n/locales/en/list-sorting";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { Select } from "./select";
import styles from "./sort-control.module.css";

export type SortDirection = "asc" | "desc";

/** Words of the sorting; `sortedBy` names an unusual order for the chip that resets it. */
export function useSortText() {
  const translate = useOptionalI18n()?.t;
  const say = (key: keyof typeof listSorting, values?: TranslationValues) =>
    translate ? translate(key, values) : interpolateTranslation(listSorting[key], values);
  const orders: Record<SortDirection, string> = { desc: say("common.descending"), asc: say("common.ascending") };
  return {
    sorting: say("common.sorting"),
    orders,
    changeOrder: (now: SortDirection, next: SortDirection) => say("common.change_order", { now: orders[now], next: orders[next] }),
    sortedBy: (label: string, direction: SortDirection) => `${label.toLowerCase()}: ${orders[direction]}`,
  };
}

/** A square icon button of the same size and look as the sort order, such as the filters beside it. */
export function SquareButton({ label, ...props }: Omit<ComponentProps<"button">, "className"> & { label: string }) {
  return <button type="button" title={label} aria-label={label} {...props} className={styles.square} />;
}

/** The one sorting of v2 lists: the order icon and the "Sorting" button with the fields. */
export function SortControl<T extends string>({ field, direction, options, onSort }: {
  field: T;
  direction: SortDirection;
  options: ReadonlyArray<{ value: T; label: string }>;
  /** Without a direction only the field was chosen; the page decides which order it gets. */
  onSort: (field: T, direction?: SortDirection) => void;
}) {
  const { sorting, orders, changeOrder } = useSortText();
  const next = direction === "desc" ? "asc" : "desc";
  const Arrow = direction === "desc" ? ArrowDownWideNarrow : ArrowUpNarrowWide;
  return (
    <div className={styles.pair}>
      <SquareButton label={changeOrder(direction, next)} title={orders[direction]} onClick={() => onSort(field, next)}>
        <Arrow size={18} aria-hidden />
      </SquareButton>
      <Select className={styles.sort} aria-label={sorting} value={field} onChange={(event) => onSort(event.target.value as T)}
        trigger={sorting}>
        {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </Select>
    </div>
  );
}
