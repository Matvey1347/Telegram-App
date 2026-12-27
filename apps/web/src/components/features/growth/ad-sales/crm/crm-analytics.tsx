"use client";

import { moneyLabel } from "@/lib/features/finance/currency-label";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
} from "@/components/ui/primitives";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useCrmSalesCopy } from "./crm-sales-copy";

function Metric({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint: string;
}) {
  return (
    <Card className="border-neutral-800 bg-[#171717] p-4">
      <p className="text-sm text-neutral-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-white">{value}</p>
      <p className="mt-1 text-xs text-neutral-500">{hint}</p>
    </Card>
  );
}

export function CrmAnalytics() {
  const t = useCrmSalesCopy();
  const displayCurrency = useFinanceValuationCurrency();
  const query = useQuery({
    queryKey: telegramCrmKeys.analytics(displayCurrency),
    queryFn: ({ signal }) => telegramCrmApi.getAnalytics(displayCurrency, signal),
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
  });
  if (query.isLoading)
    return (
      <div className="grid gap-3 md:grid-cols-4">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-28" />
        ))}
      </div>
    );
  if (query.error) return <ErrorState text={t("crmClients.analytics.failed")} />;
  const data = query.data;
  if (!data) return <EmptyState text={t("crmClients.analytics.empty")} />;
  return (
    <div className="space-y-5">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Metric
          label={t("crmClients.segment.all")}
          value={data.allClients}
          hint={t("crmClients.analytics.allHint")}
        />
        <Metric
          label={t("crmClients.analytics.tagged")}
          value={data.taggedClients}
          hint={t("crmClients.analytics.taggedHint")}
        />
        <Metric
          label={t("crmClients.analytics.untagged")}
          value={data.untaggedClients}
          hint={t("crmClients.analytics.untaggedHint")}
        />
        <Metric
          label={t("crmClients.analytics.conversion")}
          value={`${data.conversionRate}%`}
          hint={t("crmClients.analytics.conversionHint")}
        />
        <Metric
          label={t("crmClients.analytics.buyers")}
          value={data.buyers}
          hint={t("crmClients.analytics.buyersHint")}
        />
        <Metric
          label={t("crmClients.analytics.average")}
          value={data.displayAveragePaidOrderValue ? (
            <DisplayMoneyAmount compact={false} money={data.displayAveragePaidOrderValue} />
          ) : moneyLabel(data.averagePaidOrderValue, data.currency)}
          hint={t("crmClients.analytics.averageHint")}
        />
      </div>
      <Card className="border-neutral-800 bg-[#171717] p-5">
        <div className="mb-4">
          <h2 className="font-semibold text-white">{t("crmClients.analytics.growth")}</h2>
          <p className="text-sm text-neutral-500">
            {t("crmClients.analytics.growthHint")}
          </p>
        </div>
        {data.points.length ? (
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.points}>
                <CartesianGrid stroke="var(--nx-chart-grid, #262626)" />
                <XAxis dataKey="date" stroke="var(--nx-chart-axis, #737373)" />
                <YAxis allowDecimals={false} stroke="var(--nx-chart-axis, #737373)" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--nx-chart-tip, #171717)",
                    border: "1px solid var(--nx-chart-tip-line, #404040)",
                    borderRadius: 8,
                    color: "var(--nx-chart-tip-ink, #fff)",
                  }}
                  labelStyle={{ color: "var(--nx-chart-tip-ink, #d4d4d4)" }}
                  itemStyle={{ color: "var(--nx-chart-tip-ink, #fff)" }}
                />
                <Area
                  type="monotone"
                  dataKey="allClients"
                  name={t("crmClients.segment.all")}
                  stroke="var(--nx-chart-blue, #60a5fa)"
                  fill="var(--nx-chart-blue-fill, #2563eb33)"
                />
                <Area
                  type="monotone"
                  dataKey="taggedClients"
                  name={t("crmClients.segment.tagged")}
                  stroke="var(--nx-chart-amber, #fbbf24)"
                  fill="var(--nx-chart-amber-fill, #f59e0b22)"
                />
                <Area
                  type="monotone"
                  dataKey="untaggedClients"
                  name={t("crmClients.segment.untagged")}
                  stroke="var(--nx-chart-violet, #a78bfa)"
                  fill="var(--nx-chart-violet-fill, #8b5cf622)"
                />
                <Area
                  type="monotone"
                  dataKey="buyers"
                  name={t("crmClients.analytics.buyers")}
                  stroke="var(--nx-chart-green, #34d399)"
                  fill="var(--nx-chart-green-fill, #10b98122)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState text={t("crmClients.analytics.growthEmpty")} />
        )}
      </Card>
    </div>
  );
}
