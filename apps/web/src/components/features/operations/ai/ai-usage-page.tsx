"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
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
import { AiDashboardV2, AiPeriodMenu } from "./v2/ai-usage-v2";

export function AiUsagePage() {
  const v2 = useIsV2();
  const presentation = useFilterPresentation();
  const [panelOpen, setPanelOpen] = useState(false);
  // null follows the current month, also after midnight on the first day.
  const [chosen, setChosen] = useState<
    (AiPeriod & { workspaceId: string }) | null
  >(null);
  const periodOf = (workspaceId: string): AiPeriod =>
    chosen?.workspaceId === workspaceId
      ? { from: chosen.from, to: chosen.to }
      : currentAiMonth();
  return (
    <AiSection
      active="usage"
      trailing={({ workspaceId, permissions }) =>
        !permissions.view ? null : v2 ? (
          <AiPeriodMenu
            chosen={chosen?.workspaceId === workspaceId ? chosen : null}
            onOpen={() => presentation.isMobile ? presentation.setOpen(true) : setPanelOpen(!panelOpen)}
            onClear={() => setChosen(null)}
          />
        ) : (
          <FilterButton
            presentation={presentation}
            desktopOpen={panelOpen}
            toggleDesktop={() => setPanelOpen(!panelOpen)}
          />
        )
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
                  // v2 can clear a chosen period: the form starts over then.
                  key={v2 && !chosen ? `${context.workspaceId}:month` : context.workspaceId}
                  value={periodOf(context.workspaceId)}
                  onApply={(next) => {
                    setChosen({ ...next, workspaceId: context.workspaceId });
                    presentation.setOpen(false);
                  }}
                />
              </FilterSurface>
              <AiUsageView
                {...context}
                period={periodOf(context.workspaceId)}
              />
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
  const v2 = useIsV2();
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
      inModal={v2 && !!query.data}
      reached={query.data?.budgets.some(
        ({ scope, period: span, exhausted }) =>
          scope === "WORKSPACE" && span === "MONTH" && exhausted,
      )}
    />
  );
  if (query.data)
    return v2 ? (
      <AiDashboardV2 data={query.data} monthlyLimit={monthlyLimit} workspaceId={workspaceId} />
    ) : (
      <AiDashboard data={query.data} monthlyLimit={monthlyLimit} />
    );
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
