"use client";

import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";

// Whole history, including placements that are still ahead.
const ALL_DEALS = { allTime: true, dateFrom: "2000-01-01", dateTo: "2100-01-01" };

/** Leads deals counted apart from ordinary advertising; hidden until there is a leads deal. */
export function AdSalesKindStats() {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const { data } = useQuery({
    // An analytics key: every deal mutation invalidates those.
    queryKey: telegramAdSalesKeys.analyticsSummary(ALL_DEALS),
    queryFn: () => telegramAdSalesApi.analyticsSummary(ALL_DEALS),
  });
  if (!data?.leadDealsCount) return null;
  const items = [
    { label: i18n?.t("adSale.statsLeads") ?? "Leads", value: data.leadsCount ?? 0 },
    { label: i18n?.t("adSale.statsLeadDeals") ?? tx("Lead deals"), value: data.leadDealsCount },
    { label: i18n?.t("adSale.statsAdPlacements") ?? tx("Ad placements"), value: data.adPlacementsCount ?? 0 },
  ];
  return (
    <Card>
      <dl data-testid="ad-sales-kind-stats" className="grid grid-cols-3 gap-3">
        {items.map((item) => (
          <div key={item.label} className="min-w-0">
            <dt className="break-words text-xs text-neutral-400">{item.label}</dt>
            <dd className="text-lg font-semibold tabular-nums text-white">{item.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
