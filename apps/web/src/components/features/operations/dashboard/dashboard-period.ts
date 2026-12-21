export type DashboardPeriod = {
  dateFrom: string;
  dateTo: string;
};

export function formatDashboardDate(date: Date, timezone?: string) {
  if (timezone) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
    return `${value("year")}-${value("month")}-${value("day")}`;
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function currentCalendarMonthPeriod(now = new Date()): DashboardPeriod {
  return {
    dateFrom: formatDashboardDate(
      new Date(now.getFullYear(), now.getMonth(), 1),
    ),
    dateTo: formatDashboardDate(
      new Date(now.getFullYear(), now.getMonth() + 1, 0),
    ),
  };
}

export function currentCalendarWeekPeriod(now = new Date()): DashboardPeriod {
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  first.setDate(first.getDate() - (first.getDay() + 6) % 7);
  const last = new Date(first);
  last.setDate(last.getDate() + 6);
  return { dateFrom: formatDashboardDate(first), dateTo: formatDashboardDate(last) };
}
