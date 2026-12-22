"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  FilterButton,
  FilterSurface,
  useFilterPresentation,
} from "@/components/ui/filter-presentation";
import { Button } from "@/components/ui/primitives";
import { aiApi } from "@/lib/features/operations/ai-api";
import { aiKeys, aiQueryPolicy } from "@/lib/features/operations/ai-query-keys";
import { useAiText } from "./ai-copy";
import { AiDashboard } from "./ai-dashboard";
import { AiMonthlyLimit } from "./ai-monthly-limit";
import {
  AiPeriodFilter,
  currentAiMonth,
  type AiPeriod,
} from "./ai-period-filter";
import { AiSection, type AiSectionContext } from "./ai-section";

export function AiUsagePage() {
  const presentation = useFilterPresentation();
  const [panelOpen, setPanelOpen] = useState(false);
  // null follows the current month, also after midnight on the first day.
  const [chosen, setChosen] = useState<AiPeriod | null>(null);
  const period = chosen ?? currentAiMonth();
  return (
    <AiSection
      active="usage"
      trailing={({ permissions }) =>
        permissions.view ? (
          <FilterButton
            presentation={presentation}
            desktopOpen={panelOpen}
            toggleDesktop={() => setPanelOpen(!panelOpen)}
          />
        ) : null
      }
    >
      {(context) => (
        <>
          {context.permissions.view ? (
            <>
              <FilterSurface
                presentation={presentation}
                desktopOpen={panelOpen}
              >
                <AiPeriodFilter
                  value={period}
                  onApply={(next) => {
                    setChosen(next);
                    presentation.setOpen(false);
                  }}
                />
              </FilterSurface>
              <AiUsageView {...context} period={period} />
            </>
          ) : (
            <AiMonthlyLimit
              key={context.workspaceId}
              workspaceId={context.workspaceId}
            />
          )}
        </>
      )}
    </AiSection>
  );
}

function AiUsageView({
  workspaceId,
  period,
}: AiSectionContext & { period: AiPeriod }) {
  const t = useAiText();
  const filter = { ...period, workspaceId };
  const query = useQuery({
    queryKey: aiKeys.usage(workspaceId, filter),
    queryFn: () => aiApi.usage(filter),
    enabled: !!workspaceId,
    ...aiQueryPolicy,
  });
  const monthlyLimit = (
    <AiMonthlyLimit
      key={workspaceId}
      workspaceId={workspaceId}
      reached={query.data?.budgets.some(
        ({ scope, period: span, exhausted }) =>
          scope === "WORKSPACE" && span === "MONTH" && exhausted,
      )}
    />
  );
  if (query.data)
    return <AiDashboard data={query.data} monthlyLimit={monthlyLimit} />;
  return (
    <>
      {query.isError ? (
        <div role="alert" className="rounded-lg border border-rose-900 p-4">
          {t("Usage could not be loaded. Check the date range and retry.")}{" "}
          <Button variant="secondary" onClick={() => void query.refetch()}>
            {t("Retry")}
          </Button>
        </div>
      ) : (
        <div
          role="status"
          aria-busy="true"
          className="h-48 animate-pulse rounded-lg bg-neutral-900 p-5"
        >
          {t("Loading usage…")}
        </div>
      )}
      {monthlyLimit}
    </>
  );
}
