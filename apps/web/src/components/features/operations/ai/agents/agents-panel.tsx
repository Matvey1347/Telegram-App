"use client";
import type { ReactNode } from "react";
import { CirclePause, Play } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentsOverview, AgentView } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { QueryContentState } from "@/components/ui/query-content-state";
import { agentKeys, agentsApi } from "@/lib/features/operations/agents-api";
import { AgentCard } from "./agent-card";
import { AgentReportGroup } from "./agent-report-group";
import { AutopilotRow } from "./autopilot-row";
import { useAgentsText } from "./use-agents-text";

/** Everything that works by itself: agents first, then channels with the autopilot. */
export function AgentsPanel({ workspaceId }: { workspaceId: string }) {
  const { t } = useAgentsText();
  const v2 = useIsV2();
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
    // Something changed meanwhile, for example the connected group.
    onError: () => void client.invalidateQueries({ queryKey }),
  });
  const data = query.data;
  const act = (start: () => Promise<AgentsOverview>) => action.mutate(start);
  return (
    <QueryContentState
      isLoading={query.isLoading}
      isError={query.isError}
      isEmpty={!data?.agents.length && !(data?.canManage && (data.stopped || data.anyActive))}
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
            {data.canManage && (!v2 || data.stopped || (data.anyActive ?? data.agents.some((agent) => agent.enabled || agent.running))) ? (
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
          {data.reportGroup ? (
            <AgentReportGroup
              group={data.reportGroup}
              busy={action.isPending}
              onChoose={(chatId) =>
                act(() => agentsApi.chooseReportGroup(chatId))
              }
            />
          ) : null}
          <List title={t("agentsTitle")}>
            {leadFirst(data.agents).map((agent) => (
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
          </List>
          <List title={t("autopilots")}>
            {data.autopilots?.length ? (
              data.autopilots.map((autopilot) => (
                <AutopilotRow key={autopilot.channelId} autopilot={autopilot} />
              ))
            ) : (
              <li className="px-4 py-3 text-sm text-neutral-400">
                {t("noAutopilots")}
              </li>
            )}
          </List>
        </div>
      ) : null}
    </QueryContentState>
  );
}

const leadFirst = (agents: AgentView[]) => [
  ...agents.filter(({ key }) => key === "lead"),
  ...agents.filter(({ key }) => key !== "lead"),
];

function List({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-neutral-300">{title}</h2>
      <ul
        aria-label={title}
        className="divide-y divide-neutral-800 overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900/60"
      >
        {children}
      </ul>
    </section>
  );
}
