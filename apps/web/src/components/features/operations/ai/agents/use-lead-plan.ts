import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AgentPlanDecision,
  AgentPlanItemView,
} from "@telegram-system/shared";
import { agentKeys, leadPlanApi } from "@/lib/features/operations/agents-api";

/** The plan of the lead agent and the owner's decisions about it. */
export function useLeadPlan(workspaceId: string, reportId?: string) {
  const client = useQueryClient();
  const queryKey = agentKeys.plan(workspaceId);
  const query = useQuery({
    queryKey,
    queryFn: leadPlanApi.items,
    enabled: !!workspaceId,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
  // A new report brings a new plan, however the page has learnt about the report.
  const seen = useRef(reportId);
  useEffect(() => {
    if (seen.current === reportId) return;
    seen.current = reportId;
    void client.invalidateQueries({ queryKey: agentKeys.plan(workspaceId) });
  }, [client, reportId, workspaceId]);
  const decide = useMutation({
    mutationFn: async (input: {
      item: AgentPlanItemView;
      decision: AgentPlanDecision;
    }) => {
      await client.cancelQueries({ queryKey });
      return leadPlanApi.decide(input.item.id, input.decision);
    },
    onSuccess: (plan, { item, decision }) => {
      client.setQueryData(queryKey, plan);
      // The agent has got a run, so its state on the page is old.
      if (item.command && decision === "ACCEPT")
        void client.invalidateQueries({
          queryKey: agentKeys.overview(workspaceId),
        });
    },
    // Somebody may have decided already: show how it is now.
    onError: () => void client.invalidateQueries({ queryKey }),
  });
  return { query, items: query.data?.items ?? [], decide };
}
