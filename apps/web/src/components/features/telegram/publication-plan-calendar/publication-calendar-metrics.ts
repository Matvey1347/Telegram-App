/** Views in thousands ("1,2 тыс." or "1.2K"); tiny non-zero values read "<0,1 тыс.". */
export function formatViewsInThousands(views: number, locale: string): string {
  const [unit, least] = locale.startsWith("ru") ? [" тыс.", "<0,1"] : ["K", "<0.1"];
  if (views > 0 && views < 50) return `${least}${unit}`;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(views / 1000)}${unit}`;
}

/** Plain count with grouping. */
export function formatObservedCount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value);
}
