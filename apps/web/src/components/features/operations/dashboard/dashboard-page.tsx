"use client";

import { useMemo, useState } from "react";
import type { DashboardRequestPrice } from "@telegram-system/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Megaphone, WalletCards, Users } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import {
  Button,
  Card,
  DateRangeInput,
  ErrorState,
  FormField,
  PageHeader,
  Skeleton,
} from "@/components/ui/primitives";
import {
  getDashboardSummary,
  getDashboardComparison,
  setDashboardRequestPrice,
  type DashboardSummary,
} from "@/lib/api";
import type { DisplayMoney } from "@telegram-system/shared";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { dashboardKeys } from "@/lib/query-keys";
import {
  currentCalendarMonthPeriod,
  currentCalendarWeekPeriod,
  type DashboardPeriod,
} from "./dashboard-period";
import { DashboardBotConversion } from "./dashboard-bot-conversion";
import { DashboardComparison } from "./dashboard-comparison";
import { DashboardFinanceRings } from "./dashboard-insights";
import { DashboardTheories } from "./dashboard-theories";

type RangeMode = "week" | "month" | "custom";

export function DashboardPage() {
  return <AppShell><DashboardPageContent /></AppShell>;
}

function DashboardPageContent() {
  const queryClient = useQueryClient();
  const displayCurrency = useFinanceValuationCurrency();
  const ru = useOptionalI18n()?.locale === "ru";
  const month = useMemo(() => currentCalendarMonthPeriod(), []);
  const week = useMemo(() => currentCalendarWeekPeriod(), []);
  const [mode, setMode] = useState<RangeMode>("month");
  const [custom, setCustom] = useState<DashboardPeriod>(month);
  const period = mode === "week" ? week : mode === "custom" ? custom : month;
  const valid = Boolean(
    period.dateFrom && period.dateTo && period.dateFrom <= period.dateTo,
  );
  const summary = useQuery({
    queryKey: dashboardKeys.summary(mode, period.dateFrom, period.dateTo, displayCurrency),
    queryFn: () => getDashboardSummary(displayCurrency ? { ...period, displayCurrency } : period),
    enabled: valid,
    placeholderData: () => undefined,
    staleTime: 15 * 60_000,
  });
  const comparison = useQuery({
    queryKey: dashboardKeys.comparison(period.dateFrom, period.dateTo, displayCurrency),
    queryFn: () => getDashboardComparison(displayCurrency ? { ...period, displayCurrency } : period),
    enabled: valid,
    placeholderData: () => undefined,
    staleTime: 15 * 60_000,
  });
  const savePrice = async (price: DashboardRequestPrice) => {
    const workspace = localStorage.getItem("selected-workspace-id");
    const saved = await setDashboardRequestPrice(price);
    if (localStorage.getItem("selected-workspace-id") === workspace) {
      await queryClient.invalidateQueries({
        queryKey: dashboardKeys.summary(),
      });
    }
    return saved;
  };

  return (
    <>
      <PageHeader
        title={ru ? "Дашборд" : "Dashboard"}
        subtitle={
          ru
            ? "Эффективность каналов и проверка теорий"
            : "Channel performance and hypothesis testing"
        }
      />
      <Card>
        <div className="flex flex-wrap items-end gap-2">
          {(
            [
              ["week", ru ? "Текущая неделя" : "Current week"],
              ["month", ru ? "Текущий месяц" : "Current month"],
              ["custom", ru ? "Свой период" : "Custom period"],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              variant={mode === key ? "primary" : "secondary"}
              onClick={() => setMode(key)}
            >
              {key === "week" && <CalendarDays size={16} />}
              {label}
            </Button>
          ))}
          {mode === "custom" && (
            <div className="w-full max-w-[420px] pt-2 sm:ml-2 sm:w-auto sm:min-w-[360px] sm:pt-0">
              <FormField label={ru ? "Период" : "Period"}>
                <DateRangeInput
                  from={custom.dateFrom}
                  to={custom.dateTo}
                  onChange={({ from, to }) =>
                    setCustom({ dateFrom: from, dateTo: to })
                  }
                />
              </FormField>
            </div>
          )}
        </div>
      </Card>
      <div className="mt-6 space-y-6">
        {summary.isLoading && !summary.data && <DashboardSkeleton />}
        {summary.isError && (
          <ErrorState
            text={
              ru
                ? "Не удалось загрузить дашборд"
                : "Could not load the dashboard"
            }
            onRetry={() => void summary.refetch()}
          />
        )}
        <DashboardBotConversion
          periods={comparison.data?.periods}
          loading={comparison.isLoading}
        />
        <DashboardOverview data={summary.data} />
        {summary.data?.displayMoney?.financeMix && (
          <DashboardFinanceRings mix={summary.data.displayMoney.financeMix} />
        )}
        <DashboardTheories
          evidence={comparison.data?.postcardTheory}
          period={period}
        />
        {comparison.isLoading && (
          <Card>
            <Skeleton className="h-48 w-full" />
          </Card>
        )}
        {comparison.isError && (
          <ErrorState
            text={
              ru
                ? "Не удалось загрузить сравнение периодов"
                : "Could not load period comparison"
            }
            onRetry={() => void comparison.refetch()}
          />
        )}
        {comparison.data && (
          <DashboardComparison
            data={comparison.data}
            savedPrice={summary.data?.dashboardRequestPrice}
            canEditPrice={summary.data?.canEditDashboardRequestPrice}
            onSavePrice={savePrice}
          />
        )}
      </div>
    </>
  );
}

export function DashboardOverview({ data }: { data?: DashboardSummary }) {
  return data ? <DashboardMetrics data={data} /> : null;
}

function DashboardMetrics({ data }: { data: DashboardSummary }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const primaryCurrency = data.primaryCurrency ?? "USD";
  const money = (
    value: number | null | undefined,
    valued?: DisplayMoney,
  ) => value == null ? "—" : (
    <DisplayMoneyAmount
      money={valued ?? { amount: String(value), currency: primaryCurrency }}
      compact={false}
    />
  );
  const headline = data.displayMoney;
  const hasAudience = Number(data.activeSubscribersEstimate) > 0;
  const incomeBreakdown = data.incomeBreakdownForPeriod ?? {
    channels: data.incomeForPeriod,
    other: 0,
  };

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {data.revenuePerActiveSubscriber !== undefined && (
        <Card className="overflow-hidden border-emerald-900/70 bg-emerald-950/20">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex min-w-0 items-center gap-2 text-sm font-medium text-emerald-300">
              <Users size={18} className="shrink-0" aria-hidden />
              Revenue per active subscriber
            </h3>
            <span className="shrink-0 whitespace-nowrap text-2xl font-semibold tabular-nums tracking-tight text-white sm:text-3xl">
              {money(data.revenuePerActiveSubscriber, headline?.revenuePerActiveSubscriber)}
            </span>
          </div>
          <p className="mt-3 text-sm text-neutral-400">
            {hasAudience ? (
              <>
                {money(incomeBreakdown.channels, headline?.channelRevenue)}{" "}
                channel revenue divided by{" "}
                {data.activeSubscribersEstimate.toLocaleString()} active
                subscribers.
              </>
            ) : (
              "Active subscriber data is required to calculate this metric."
            )}
          </p>
        </Card>
      )}
      {data.advertisingRevenueForPeriod !== undefined && (
        <Card>
          <h3 className="mb-3 flex items-center gap-2 text-sm font-medium text-neutral-300">
            <Megaphone size={18} aria-hidden />
            {ru ? "Выручка от продажи рекламы" : "Advertising sales revenue"}
          </h3>
          <div className="tabular-nums text-4xl font-semibold tracking-tight text-white sm:text-5xl">
            {money(data.advertisingRevenueForPeriod, headline?.advertisingRevenue)}
          </div>
          {data.advertisingRevenueRecognitionForPeriod && (
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-neutral-400">{ru ? "Подтверждённые размещения" : "Confirmed placements"}</dt>
                <dd className="tabular-nums">{money(data.advertisingRevenueRecognitionForPeriod.confirmed, headline?.advertisingRecognition?.confirmed)}</dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-amber-300">{ru ? "Запланированные размещения" : "Scheduled placements"}</dt>
                <dd className="tabular-nums">{money(data.advertisingRevenueRecognitionForPeriod.scheduled, headline?.advertisingRecognition?.scheduled)}</dd>
              </div>
              <div className="border-t border-neutral-800 pt-2 text-xs text-neutral-400">
                {ru ? "Не включено в выручку (полученные оплаты за период)" : "Excluded from revenue (cash received during period)"}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-neutral-400">{ru ? "Нераспределённые оплаты" : "Unallocated cash"}</dt>
                <dd className="tabular-nums">{money(data.advertisingRevenueRecognitionForPeriod.unallocatedCash, headline?.advertisingRecognition?.unallocatedCash)}</dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-neutral-400">{ru ? "Оплаты на проверке" : "Cash requiring review"}</dt>
                <dd className="tabular-nums">{money(data.advertisingRevenueRecognitionForPeriod.ambiguousCash, headline?.advertisingRecognition?.ambiguousCash)}</dd>
              </div>
            </dl>
          )}
        </Card>
      )}
      {data.cashFlowForPeriod && (
        <Card>
          <h3 className="mb-3 text-sm font-medium text-neutral-300">
            {ru ? "Операционный денежный поток" : "Operating cash flow"}
          </h3>
          <p className="text-xs text-neutral-400">
            {ru ? "По датам фактических операций, не размещений. Без инвестиций, переводов и корректировок баланса." : "By actual transaction dates, not placement dates. Excludes investments, transfers, and balance adjustments."}
          </p>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-2">
              <dt>{ru ? "Поступления" : "Money received"}</dt>
              <dd className="tabular-nums">{money(data.cashFlowForPeriod.income, headline?.cashFlow?.income)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>{ru ? "Расходы" : "Money spent"}</dt>
              <dd className="tabular-nums">{money(data.cashFlowForPeriod.expenses, headline?.cashFlow?.expenses)}</dd>
            </div>
            <div className="flex justify-between gap-2 border-t border-neutral-800 pt-2 font-semibold">
              <dt>{ru ? "Чистый операционный поток" : "Net operating cash flow"}</dt>
              <dd className="tabular-nums">{money(data.cashFlowForPeriod.net, headline?.cashFlow?.net)}</dd>
            </div>
          </dl>
        </Card>
      )}
      {data.accountBalances && (
        <Card>
          <h3 className="mb-3 flex items-center gap-2 text-sm font-medium text-neutral-300">
            <WalletCards size={18} aria-hidden />
            {ru ? "Остаток на всех счетах" : "Balance across all accounts"}
          </h3>
          <div className="tabular-nums text-4xl font-semibold tracking-tight text-white sm:text-5xl">
            {headline?.accountBalance
              ? headline.accountBalance.map((balance) => (
                  <div key={balance.currency}><DisplayMoneyAmount money={balance} compact={false} /></div>
                ))
              : money(data.totalBalancePrimary)}
          </div>
        </Card>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div
      className="mt-6 space-y-6"
      aria-label="Loading dashboard"
      role="status"
    >
      <Card>
        <Skeleton className="mb-4 h-5 w-56" />
        <Skeleton className="h-12 w-64 max-w-full" />
      </Card>
      <Card className="space-y-4">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </Card>
      <span className="sr-only">Loading dashboard</span>
    </div>
  );
}
