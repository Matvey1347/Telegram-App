"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeft, Check, Table2 } from "lucide-react";
import { CardMenuAction } from "@/components/ui/card-actions-menu";
import {
  DateRangeInput,
  ErrorState,
  Skeleton,
} from "@/components/ui/primitives";
import { Button, PageHeader } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import {
  type DashboardPeriodState,
  useDashboardComparison,
  useDashboardPeriod,
  useDashboardSummary,
} from "../use-dashboard-summary";
import { AnalyticsResult, AnalyticsSplits } from "./analytics-money";
import {
  AnalyticsBotRequests,
  AnalyticsChannelRanking,
} from "./analytics-requests";
import { AnalyticsTests } from "./analytics-tests";
import styles from "./analytics-v2.module.css";

/** The period and the detailed view (every classic block, passed as children) sit under "⋯". */
export function AnalyticsV2({
  children,
}: {
  children: (range: DashboardPeriodState) => ReactNode;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const range = useDashboardPeriod();
  const [details, setDetails] = useState(false);
  const { mode, setMode, custom, setCustom } = range;
  const labels = {
    week: ru ? "Текущая неделя" : "Current week",
    month: ru ? "Текущий месяц" : "Current month",
    custom: ru ? "Свой период" : "Custom period",
  };
  return (
    <div className={styles.page}>
      <PageHeader
        title={ru ? "Аналитика" : "Analytics"}
        menu={{
          label: ru ? "Период и подробности" : "Period and details",
          children: (
            <>
              {(["week", "month", "custom"] as const).map((key) => (
                <CardMenuAction
                  key={key}
                  label={labels[key]}
                  icon={
                    <Check
                      size={16}
                      aria-hidden
                      className={key === mode ? "" : "invisible"}
                    />
                  }
                  aria-current={key === mode}
                  onClick={() => setMode(key)}
                />
              ))}
              <CardMenuAction
                label={ru ? "Подробные данные" : "Detailed data"}
                icon={<Table2 size={16} aria-hidden />}
                aria-current={details}
                onClick={() => setDetails(true)}
              />
            </>
          ),
        }}
        filter={
          mode === "month"
            ? undefined
            : { label: labels[mode], clear: () => setMode("month") }
        }
      />
      {mode === "custom" && (
        <div className="mt-3 max-w-[420px]">
          <DateRangeInput
            from={custom.dateFrom}
            to={custom.dateTo}
            onChange={({ from, to }) =>
              setCustom({ dateFrom: from, dateTo: to })
            }
          />
        </div>
      )}
      {details ? (
        <>
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() => setDetails(false)}
          >
            <ArrowLeft size={16} aria-hidden />
            {ru ? "К аналитике" : "Back to analytics"}
          </Button>
          {/* Four cards in a row are narrow next to the v2 menu: the headline must not break inside a number. */}
          <div className="xl:[&_.text-4xl]:text-[30px]">{children(range)}</div>
        </>
      ) : (
        <Overview range={range} onDetails={() => setDetails(true)} />
      )}
    </div>
  );
}

function Overview({
  range,
  onDetails,
}: {
  range: DashboardPeriodState;
  onDetails: () => void;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const summary = useDashboardSummary(range);
  const comparison = useDashboardComparison(range);
  const mix = summary.data?.displayMoney?.financeMix;
  return (
    <div className={styles.columns}>
      <div className={styles.column}>
        {summary.isLoading && (
          <>
            <Skeleton className="h-60 w-full" />
            <Skeleton className="h-40 w-full" />
          </>
        )}
        {summary.isError && (
          <ErrorState
            text={
              ru
                ? "Не удалось загрузить деньги за период"
                : "Could not load the money of the period"
            }
            onRetry={() => void summary.refetch()}
          />
        )}
        {summary.data && (
          <AnalyticsResult data={summary.data} comparison={comparison.data} />
        )}
        {mix && <AnalyticsSplits mix={mix} />}
        <AnalyticsTests
          evidence={comparison.data?.postcardTheory}
          period={range.period}
          onDetails={onDetails}
        />
      </div>
      <div className={styles.column}>
        {comparison.isLoading && (
          <>
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-64 w-full" />
          </>
        )}
        {comparison.isError && (
          <ErrorState
            text={
              ru
                ? "Не удалось загрузить заявки и каналы"
                : "Could not load requests and channels"
            }
            onRetry={() => void comparison.refetch()}
          />
        )}
        {comparison.data && (
          <>
            <AnalyticsBotRequests data={comparison.data} />
            <AnalyticsChannelRanking data={comparison.data} />
          </>
        )}
      </div>
    </div>
  );
}
