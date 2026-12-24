"use client";
import { CirclePause, Play } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentsOverview } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import { QueryContentState } from "@/components/ui/query-content-state";
import { agentKeys, agentsApi } from "@/lib/features/operations/agents-api";
import { AgentCard } from "./agent-card";
import { useAgentsText } from "./use-agents-text";

/** All agents of the workspace: state, switches, reports and changes. */
export function AgentsPanel({ workspaceId }: { workspaceId: string }) {
  const { t } = useAgentsText();
  const client = useQueryClient();
  const queryKey = agentKeys.overview(workspaceId);
  const query = useQuery({
    queryKey,
    queryFn: agentsApi.overview,
    enabled: !!workspaceId,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
  // One action at a time: each answer replaces the whole overview.
  const action = useMutation({
    mutationFn: async (start: () => Promise<AgentsOverview>) => {
      await client.cancelQueries({ queryKey });
      return start();
    },
    onSuccess: (overview) => client.setQueryData(queryKey, overview),
  });
  const data = query.data;
  const act = (start: () => Promise<AgentsOverview>) => action.mutate(start);
  return (
    <QueryContentState
      isLoading={query.isLoading}
      isError={query.isError}
      isEmpty={!data?.agents.length}
      loadingText={t("loading")}
      errorText={t("loadError")}
      emptyText={t("none")}
      onRetry={() => void query.refetch()}
    >
      {data ? (
        <div className="space-y-5">
          <div
            role={data.stopped ? "alert" : undefined}
            className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
              data.stopped
                ? "border-amber-700 bg-amber-950/30"
                : "border-neutral-800 bg-neutral-900/60"
            }`}
          >
            <p className="text-sm text-neutral-300">
              {t(data.stopped ? "stoppedNote" : "workNote")}
            </p>
            {data.canManage ? (
              <Button
                variant={data.stopped ? "primary" : "danger"}
                disabled={action.isPending}
                onClick={() => act(() => agentsApi.setStopped(!data.stopped))}
              >
                {data.stopped ? (
                  <Play aria-hidden="true" />
                ) : (
                  <CirclePause aria-hidden="true" />
                )}
                {t(data.stopped ? "resume" : "stopAll")}
              </Button>
            ) : null}
          </div>
          {data.agents.map((agent) => (
            <AgentCard
              key={agent.key}
              workspaceId={workspaceId}
              agent={agent}
              stopped={data.stopped}
              canManage={data.canManage}
              busy={action.isPending}
              refreshing={query.isFetching}
              onRefresh={() =>
                void client.invalidateQueries({
                  queryKey: agentKeys.all(workspaceId),
                })
              }
              act={act}
            />
          ))}
        </div>
      ) : null}
    </QueryContentState>
  );
}
