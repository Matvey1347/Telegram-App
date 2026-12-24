"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getDashboardSummary } from "@/lib/api";
import { dashboardKeys } from "@/lib/query-keys";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { currentCalendarMonthPeriod, currentCalendarWeekPeriod, type DashboardPeriod } from "./dashboard-period";

export type RangeMode = "week" | "month" | "custom";

/** The period choice of the dashboard: current week, current month or own dates. */
export function useDashboardPeriod() {
  const month = useMemo(() => currentCalendarMonthPeriod(), []);
  const week = useMemo(() => currentCalendarWeekPeriod(), []);
  const [mode, setMode] = useState<RangeMode>("month");
  const [custom, setCustom] = useState<DashboardPeriod>(month);
  const period = mode === "week" ? week : mode === "custom" ? custom : month;
  const valid = Boolean(period.dateFrom && period.dateTo && period.dateFrom <= period.dateTo);
  return { mode, setMode, custom, setCustom, period, valid };
}

export type DashboardPeriodState = ReturnType<typeof useDashboardPeriod>;

/** One read (and one cache entry) for both designs, so their figures cannot differ. */
export function useDashboardSummary({ mode, period, valid }: Pick<DashboardPeriodState, "mode" | "period" | "valid">) {
  const displayCurrency = useFinanceValuationCurrency();
  return useQuery({
    queryKey: dashboardKeys.summary(mode, period.dateFrom, period.dateTo, displayCurrency),
    queryFn: () => getDashboardSummary(displayCurrency ? { ...period, displayCurrency } : period),
    enabled: valid,
    placeholderData: () => undefined,
    staleTime: 15 * 60_000,
  });
}
