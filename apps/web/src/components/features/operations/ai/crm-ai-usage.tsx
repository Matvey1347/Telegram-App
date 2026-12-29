"use client";
import Link from "@/components/navigation/link";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useQuery } from "@tanstack/react-query";
import { authApi } from "@/lib/api";
import { authKeys } from "@/lib/query-keys";
import { aiApi } from "@/lib/features/operations/ai-api";
import { aiKeys, aiQueryPolicy } from "@/lib/features/operations/ai-query-keys";
import { aiCost, aiNumber, aiPermissions } from "./ai-format";

/** One workspace summary shared by Inbox and Discovery; refreshes after AI operations. */
export function CrmAiUsage() {
  const ru = useOptionalI18n()?.locale === "ru";
  const me = useQuery({ queryKey: authKeys.me(), queryFn: authApi.me, staleTime: 300_000 });
  const workspaceId = me.data?.workspace.id ?? "";
  const today = new Date().toISOString().slice(0, 10);
  const filter = { workspaceId, scope: "ALL" as const, from: `${today.slice(0, 7)}-01`, to: today };
  const allowed = aiPermissions(me.data?.workspace.access).view;
  const usage = useQuery({
    queryKey: aiKeys.usage(workspaceId, filter), queryFn: () => aiApi.usage(filter),
    enabled: allowed && !!workspaceId, ...aiQueryPolicy,
  });
  if (!allowed) return null;
  const totals = usage.data?.summary.selected;
  const text = ru ? {
    label: "Расходы AI", loading: "Загрузка расходов…", error: "Расходы недоступны",
    retry: "Повторить", month: "Расходы за текущий месяц", tokens: "токенов",
    requests: "запросов", pending: "в обработке", empty: "Нет данных о расходах",
    statistics: "Статистика →", unknown: "неизвестно",
  } : {
    label: "AI Usage", loading: "Loading AI spend…", error: "AI spend unavailable",
    retry: "Retry", month: "Current month spend", tokens: "tokens",
    requests: "requests", pending: "pending", empty: "No AI spend data",
    statistics: "Statistics →", unknown: "unknown",
  };
  return <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-t border-neutral-800 px-4 py-2 text-xs text-neutral-400" aria-label={text.label}>
    <span className="font-medium text-neutral-200">{text.label}</span>
    {usage.isLoading ? <span role="status">{text.loading}</span> : usage.isError ? <span role="alert">{text.error} <button className="text-blue-300" onClick={() => void usage.refetch()}>{text.retry}</button></span> : totals ? <>
      <span className="font-medium tabular-nums text-neutral-200" title={text.month}>{aiCost(totals, text.unknown)}</span>
      <span className="tabular-nums">{aiNumber(totals.totalTokens)} {text.tokens}</span>
      <span className="tabular-nums">{aiNumber(totals.requests)} {text.requests}</span>
      {usage.data?.pendingRequests ? <span>{usage.data.pendingRequests} {text.pending}</span> : null}
    </> : <span>{text.empty}</span>}
    <Link className="ml-auto inline-flex min-h-7 items-center text-blue-300 hover:text-blue-200" href="/ai/usage">{text.statistics}</Link>
  </div>;
}
