"use client";

import { useQuery } from "@tanstack/react-query";
import { Card, EmptyState, LoadingState } from "@/components/ui/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { useUiText } from "@/i18n/ui-text";

function money(value: string | number | null | undefined) {
  return Number(value ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function AdSalesDashboardCard() {
  const tx = useUiText();
  const query = useQuery({
    queryKey: telegramAdSalesKeys.analyticsSummary({ rangeDays: 30 }),
    queryFn: () => telegramAdSalesApi.analyticsSummary({ rangeDays: 30 }),
  });

  if (query.isLoading) return <LoadingState text={tx("Loading ad-sales summary…")} />;
  if (!query.data) return <EmptyState text={tx("No ad-sales analytics yet.")} />;

  const summary = query.data;

  return (
    <Card>
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">{tx("Ad Sales")}</h2>
          <p className="text-sm text-neutral-500">{tx("Business summary for the last 30 days")}</p>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <DashboardStat label={tx("Revenue this month")} value={money(summary.revenueThisMonth)} />
        <DashboardStat label={tx("Paid revenue")} value={money(summary.paidRevenue)} />
        <DashboardStat label={tx("Receivable")} value={money(summary.accountsReceivable)} />
        <DashboardStat label={tx("Fill rate")} value={`${summary.slotFillRate}%`} />
        <DashboardStat label={tx("Average CPM")} value={money(summary.averageCpm)} />
        <DashboardStat label={tx("Upcoming placements")} value={String(summary.upcomingPlacements)} />
        <DashboardStat label={tx("Available next 7 days")} value={String(summary.availableSlotsNext7Days)} />
        <DashboardStat label={tx("Deletion failures")} value={String(summary.deletionFailuresCount)} />
      </div>
    </Card>
  );
}

function DashboardStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-4">
      <p className="text-sm text-neutral-400">{label}</p>
      <p className="mt-2 text-xl font-semibold text-white">{value}</p>
    </div>
  );
}
