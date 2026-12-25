"use client";

import Link from "@/components/navigation/link";
import { useQuery } from "@tanstack/react-query";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import { Amount } from "@/components/ui/v2/amount";
import { workspaceMembersApi } from "@/lib/api";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { workspacePathIsAllowed } from "@/lib/features/workspace/workspace-route-access";
import { workspaceKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { NameAvatar } from "./name-avatar";
import styles from "./analytics-v2.module.css";

const TEAM = "/workspace-members";
const FACES = 5;

/** Who put how much in, for all time and not for the chosen period. The team page has the figure of each person. */
export function AnalyticsInvestors({ currency }: { currency: string }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const context = useAppShellWorkspace();
  const access = context?.availableWorkspaces.find((item) => item.id === context.workspaceId)?.access;
  // The capital splits above also open with other finance rights; amounts by person need this one.
  const canView = workspaceCan(access, "finance.view");
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: workspaceKeys.investors(),
    queryFn: workspaceMembersApi.investmentsSummary,
    staleTime: 300_000,
    enabled: canView,
  });
  if (!canView) return null;
  if (isLoading) return <Skeleton className="h-20 w-full" />;
  if (isError)
    return <ErrorState text={ru ? "Не удалось загрузить, кто сколько вложил" : "Could not load who invested how much"} onRetry={() => void refetch()} />;
  const investors = (data ?? []).filter((item) => item.totalInvestedPrimary > 0)
    .sort((a, b) => b.totalInvestedPrimary - a.totalInvestedPrimary);
  if (!investors.length) return null;
  const total = investors.reduce((sum, item) => sum + item.totalInvestedPrimary, 0);
  const names = investors.map(({ member }) => member.user.name || member.user.email);
  const content = <>
    <span>
      {ru ? "Кто сколько вложил" : "Who invested how much"}
      <span className={styles.people}>
        <span role="img" aria-label={names.join(", ")}>
          {names.slice(0, FACES).map((name, index) => <NameAvatar key={investors[index].member.id} name={name} />)}
        </span>
        {names.length > FACES && `+${names.length - FACES} `}{ru ? "за всё время" : "all time"}
      </span>
    </span>
    <b><Amount money={{ amount: String(Math.round(total * 100) / 100), currency }} /></b>
  </>;
  const className = `${styles.card} ${styles.investors}`;
  return workspacePathIsAllowed(TEAM, access)
    ? <Link href={TEAM} className={className}>{content}</Link>
    : <div className={className}>{content}</div>;
}
