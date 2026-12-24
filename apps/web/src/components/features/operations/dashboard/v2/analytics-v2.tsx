"use client";

import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { CardMenuAction } from "@/components/ui/card-actions-menu";
import { DateRangeInput } from "@/components/ui/primitives";
import { PageHeader } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { type DashboardPeriodState, useDashboardPeriod } from "../use-dashboard-summary";

/** Every block of the classic dashboard; the period sits under "⋯" and a chosen one stays visible. */
export function AnalyticsV2({ children }: { children: (range: DashboardPeriodState) => ReactNode }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const range = useDashboardPeriod();
  const { mode, setMode, custom, setCustom } = range;
  const labels = {
    week: ru ? "Текущая неделя" : "Current week",
    month: ru ? "Текущий месяц" : "Current month",
    custom: ru ? "Свой период" : "Custom period",
  };
  return (
    <>
      <PageHeader
        title={ru ? "Аналитика" : "Analytics"}
        subtitle={mode === "month" ? labels.month : undefined}
        menu={{
          label: ru ? "Период" : "Period",
          children: (["week", "month", "custom"] as const).map((key) => (
            <CardMenuAction
              key={key}
              label={labels[key]}
              icon={<Check size={16} aria-hidden className={key === mode ? "" : "invisible"} />}
              aria-current={key === mode}
              onClick={() => setMode(key)}
            />
          )),
        }}
        filter={mode === "month" ? undefined : { label: labels[mode], clear: () => setMode("month") }}
      />
      {mode === "custom" && (
        <div className="mt-3 max-w-[420px]">
          <DateRangeInput
            from={custom.dateFrom}
            to={custom.dateTo}
            onChange={({ from, to }) => setCustom({ dateFrom: from, dateTo: to })}
          />
        </div>
      )}
      {/* Four cards in a row are narrow next to the v2 menu: the headline must not break inside a number. */}
      <div className="xl:[&_.text-4xl]:text-[30px]">{children(range)}</div>
    </>
  );
}
