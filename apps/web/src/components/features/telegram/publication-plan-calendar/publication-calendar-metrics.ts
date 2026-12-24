const thousands = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

/** Views in thousands ("1,2 тыс."); tiny non-zero values read "<0,1 тыс.". */
export function formatViewsInThousands(views: number): string {
  if (views > 0 && views < 50) return "<0,1 тыс.";
  return `${thousands.format(views / 1000)} тыс.`;
}

/** Plain count with grouping; undefined while the metric is not observed. */
export function formatObservedCount(value: number | undefined): string | null {
  return value == null ? null : new Intl.NumberFormat("ru-RU").format(value);
}
