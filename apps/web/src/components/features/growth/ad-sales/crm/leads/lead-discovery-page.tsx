"use client";
import { useLeadText } from "./lead-copy";
import { useEffect, useState } from "react";
import { useActiveApiRequestScope } from "@/hooks/use-active-api-request-scope";
import { withFreshApiReads } from "@/lib/http/api-client";
import { Radio, Users } from "lucide-react";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/layout/app-shell";
import { authApi } from "@/lib/api";
import { authKeys } from "@/lib/query-keys";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import {
  leadAccess,
  leadKeys,
  leadQueryPolicy,
} from "@/lib/features/growth/lead-discovery-query";
import { CrmNavigation } from "../crm-navigation";
import { LeadSources } from "./lead-sources";
import { LeadCandidates } from "./lead-candidates";
import { LeadQueryState } from "./lead-query-state";
import { LeadSourceForm } from "./lead-source-form";
import { Button, ErrorState } from "@/components/ui/primitives";
export function LeadDiscoveryPage() {
  return <AppShell><LeadDiscoveryWorkspace /></AppShell>;
}

function LeadDiscoveryWorkspace() {
  const activeScope = useActiveApiRequestScope();
  const t = useLeadText();
  const ru = useOptionalI18n()?.locale === "ru";
  const [tab, setTab] = useState<"sources" | "candidates">("sources");
  const [addSource, setAddSource] = useState(false);
  const me = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    staleTime: 300_000,
  });
  const workspace = me.data?.workspace.id ?? "";
  const actorId = me.data?.user.id ?? "";
  const scopeMatches = activeScope?.workspaceId === workspace && activeScope.actorId === actorId;
  const refreshMe = me.refetch;
  useEffect(() => {
    if (!activeScope?.workspaceId || !actorId || scopeMatches) return;
    void withFreshApiReads(() => refreshMe({ cancelRefetch: false }));
  }, [activeScope?.actorId, activeScope?.workspaceId, actorId, scopeMatches, refreshMe]);
  const access = leadAccess(me.data?.workspace.access);
  const config = useQuery({
    queryKey: leadKeys.configForActor(workspace, actorId),
    queryFn: ({ signal }) => leadDiscoveryApi.configForScope({ workspaceId: workspace, actorId }, signal),
    enabled: scopeMatches && !me.isError && access.view,
    ...leadQueryPolicy,
  });
  return (
      <div className="min-w-0 space-y-4">
        <CrmNavigation />
        {me.isLoading || (me.isError && me.isFetching) ? (
          <p role="status">{t("Loading workspace access…")}</p>
        ) : me.isError ? (
          <ErrorState
            text={ru ? "Не удалось проверить доступ к рабочему пространству." : "Could not verify workspace access."}
            onRetry={() => void withFreshApiReads(() => refreshMe({ cancelRefetch: false }))}
            retryLabel={t("Retry")}
          />
        ) : !scopeMatches ? (
          <p role="status">{t("Loading workspace access…")}</p>
        ) : !access.view ? (
          <p role="alert">{t("Lead Discovery view permission is required.")}</p>
        ) : (
          <>
            <LeadQueryState
              loading={config.isLoading}
              error={config.isError}
              empty={false}
              onRetry={() => void config.refetch()}
            />
            {config.isSuccess && config.data ? (
              <>
                {!config.data.enabled ? <div role="status" className="rounded-lg border border-amber-900/60 bg-amber-950/20 p-4 text-sm text-amber-100">
                  Search is currently disabled. Add your sources to prepare the list; collection and analysis require the deployment and workspace permissions to be enabled.
                </div> : null}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800">
                  <div role="tablist" aria-label="Lead Discovery" className="flex gap-1">
                    <button role="tab" aria-selected={tab === "sources"} onClick={() => setTab("sources")} className={`inline-flex min-h-11 items-center gap-2 border-b-2 px-4 text-sm font-medium ${tab === "sources" ? "border-blue-500 text-white" : "border-transparent text-neutral-400 hover:text-white"}`}><Radio size={16} aria-hidden="true" />{t("Sources")}</button>
                    <button role="tab" aria-selected={tab === "candidates"} onClick={() => setTab("candidates")} className={`inline-flex min-h-11 items-center gap-2 border-b-2 px-4 text-sm font-medium ${tab === "candidates" ? "border-blue-500 text-white" : "border-transparent text-neutral-400 hover:text-white"}`}><Users size={16} aria-hidden="true" />{ru ? "Кандидаты" : "Candidates"}</button>
                  </div>
                  {tab === "sources" && config.data.canManage ? <Button type="button" onClick={() => setAddSource(true)}>{ru ? "Добавить источник" : "Add source"}</Button> : null}
                </div>
                {addSource ? <LeadSourceForm workspace={workspace} onClose={() => setAddSource(false)} /> : null}
                {tab === "sources" ? <LeadSources key={workspace} workspace={workspace} actorId={actorId} config={config.data} /> : <>
                  <LeadCandidates key={workspace} workspace={workspace} canReview={config.data.canReview}/>
                </>}
              </>
            ) : null}
          </>
        )}
      </div>
  );
}
