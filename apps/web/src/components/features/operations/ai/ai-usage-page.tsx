"use client";
import { useAiText } from "./ai-copy";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import type { AiUsageFilter } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import { aiApi } from "@/lib/features/operations/ai-api";
import { aiKeys, aiQueryPolicy } from "@/lib/features/operations/ai-query-keys";
import { AiDashboard } from "./ai-dashboard";
import { AiFilters } from "./ai-filters";
import { AiOperations } from "./ai-operations";
import { AiSection, type AiSectionContext } from "./ai-section";

export function AiUsagePage() {
  return <AiSection active="usage">{(context) => <AiUsageView {...context} />}</AiSection>;
}

function AiUsageView({ workspaceId, permissions }: AiSectionContext) {
  const t = useAiText();
  const router = useRouter();
  const [filter, setFilter] = useState<AiUsageFilter>({});
  // Managers without the usage permission only have the limits tab.
  useEffect(() => {
    if (!permissions.view) router.replace("/ai/limits");
  }, [permissions.view, router]);
  const scopedFilter = { ...filter, workspaceId };
  const query = useQuery({
    queryKey: aiKeys.usage(workspaceId, scopedFilter),
    queryFn: () => aiApi.usage(scopedFilter),
    enabled: !!workspaceId && permissions.view,
    ...aiQueryPolicy,
  });
  if (!permissions.view) return null;
  return (
    <>
      <AiFilters filter={filter} onChange={setFilter} />
      <p className="text-xs text-neutral-400">
        {t(
          "Choose up to 90 days. Leave dates empty for the last 30 days. Workspace selection uses the shared switcher.",
        )}
      </p>
      {query.isLoading ? (
        <div
          role="status"
          aria-busy="true"
          className="h-48 animate-pulse rounded-lg bg-neutral-900 p-5"
        >
          {t("Loading usage…")}
        </div>
      ) : query.isError ? (
        <div
          role="alert"
          className="rounded-lg border border-rose-900 p-4"
        >
          Usage could not be loaded. Check the date range and retry.{" "}
          <Button
            variant="secondary"
            onClick={() => void query.refetch()}
          >
            {t("Retry")}
          </Button>
        </div>
      ) : query.data ? (
        <AiDashboard data={query.data} />
      ) : null}
      <AiOperations
        key={workspaceId}
        workspaceId={workspaceId}
        filter={scopedFilter}
        canManage={permissions.manage}
      />
    </>
  );
}
