"use client";

import Link from "@/components/navigation/link";
import type { DisplayMoney } from "@telegram-system/shared";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { shownOperatingResult } from "../dashboard-cash-difference";
import { useDashboardPeriod, useDashboardSummary } from "../use-dashboard-summary";
import styles from "./today-v2.module.css";

const amounts = (list: DisplayMoney[]) =>
  list.map((money) => <span key={money.currency}><DisplayMoneyAmount money={money} compact={false} trimZeroCents /></span>);

/** Month revenue over the forest picture; opens Analytics. Figures a member may not see are left out. */
export function TodayHero() {
  const ru = useOptionalI18n()?.locale === "ru";
  const { data, isLoading, isError, refetch } = useDashboardSummary(useDashboardPeriod());
  if (isError && !data)
    return <ErrorState text={ru ? "Не удалось загрузить дашборд" : "Could not load the dashboard"} onRetry={() => void refetch()} />;
  if (isLoading) return <Skeleton className={styles.heroSkeleton} />;
  if (!data) return null;
  const currency = data.primaryCurrency ?? "USD";
  const revenue = data.advertisingRevenueForPeriod;
  const result = shownOperatingResult(data);
  const balance = data.accountBalances &&
    (data.displayMoney?.accountBalance ??
      (data.totalBalancePrimary == null ? null : [{ amount: String(data.totalBalancePrimary), currency }]));
  if (revenue === undefined && !result && !balance) return null;
  return (
    <Link href="/analytics" className={styles.hero}>
      {revenue !== undefined && <>
        <span className={styles.label}>{ru ? "Выручка от рекламы за месяц" : "Ad revenue this month"}</span>
        <span className={styles.huge}>
          {amounts([data.displayMoney?.advertisingRevenue ?? { amount: String(revenue), currency }])}
        </span>
      </>}
      <span className={styles.pair}>
        {result && <span>
          <small>{ru ? "Выручка минус расходы" : "Revenue minus expenses"}</small>
          <b data-negative={Number(result.amount) < 0}>{amounts([result])}</b>
        </span>}
        {balance && <span>
          <small>{ru ? "На всех счетах" : "On all accounts"}</small>
          <b>{amounts(balance)}</b>
        </span>}
      </span>
    </Link>
  );
}
