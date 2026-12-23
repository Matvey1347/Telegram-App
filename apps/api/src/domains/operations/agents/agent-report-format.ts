export const reportNumber = (value: number) =>
  value.toLocaleString('ru-RU', { maximumFractionDigits: value < 10 ? 1 : 0 });

/** «Просмотры: 2 076 (было 2 425, −14%)» */
export function compared(
  label: string,
  current: number | null,
  previous: number | null,
) {
  if (current === null) return `${label}: нет данных`;
  if (!previous) return `${label}: ${reportNumber(current)}`;
  const change = Math.round((current / previous - 1) * 100);
  const sign = change > 0 ? `+${change}` : String(change).replace('-', '−');
  return `${label}: ${reportNumber(current)} (было ${reportNumber(previous)}, ${change ? `${sign}%` : 'без изменений'})`;
}
