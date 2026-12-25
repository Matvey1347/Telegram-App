"use client";

import Link from "@/components/navigation/link";
import { useQuery } from "@tanstack/react-query";
import type { DisplayMoney } from "@telegram-system/shared";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import { Amount } from "@/components/ui/v2/amount";
import { memberFinanceApi, workspaceMembersApi } from "@/lib/api";
import { toDisplayMoney } from "@/lib/features/finance/money";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { workspacePathIsAllowed } from "@/lib/features/workspace/workspace-route-access";
import { memberFinanceKeys, workspaceKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useFinanceDisplay, useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { NameAvatar } from "./name-avatar";
import styles from "./analytics-v2.module.css";

const TEAM = "/workspace-members";
const FACES = 5;
/** Rounds half cents exactly as the money formatters do; `Math.round` alone differs on 18102.385. */
const toCents = new Intl.NumberFormat("en", { maximumFractionDigits: 2, useGrouping: false });

/** Who put how much in, for all time and not for the chosen period. The team page has the figure of each person. */
export function AnalyticsInvestors() {
  const ru = useOptionalI18n()?.locale === "ru";
  const context = useAppShellWorkspace();
  const access = context?.availableWorkspaces.find((item) => item.id === context.workspaceId)?.access;
  // The capital splits above also open with other finance rights; amounts by person need this one.
  const canView = workspaceCan(access, "finance.view");
  // The team page's own queries: the row adds up what that page shows, profit reinvested automatically included.
  const displayCurrency = useFinanceValuationCurrency();
  const { rates } = useFinanceDisplay();
  const members = useQuery({ queryKey: workspaceKeys.members(), queryFn: workspaceMembersApi.list, staleTime: 300_000, enabled: canView });
  const finance = useQuery({
    queryKey: memberFinanceKeys.summaries(displayCurrency),
    queryFn: () => memberFinanceApi.summaries(displayCurrency),
    staleTime: 300_000,
    enabled: canView,
  });
  if (!canView) return null;
  const failed = [members, finance].filter((query) => query.isError);
  if (failed.length)
    return <ErrorState text={ru ? "Не удалось загрузить, кто сколько вложил" : "Could not load who invested how much"}
      onRetry={() => failed.forEach((query) => void query.refetch())} />;
  if (!members.data || !finance.data) return <Skeleton className="h-20 w-full" />;
  const visible = new Map(members.data.filter((member) => !member.isHidden).map((member) => [member.id, member]));
  const investors = finance.data.flatMap(({ memberId, investments, displayMoney, primaryCurrency }) => {
    const member = visible.get(memberId);
    if (!member || investments.total <= 0) return [];
    const money: DisplayMoney = displayMoney?.investedTotal ?? { amount: String(investments.total), currency: primaryCurrency };
    // As the team page's card shows it: converted for display, then rounded.
    const shown = toDisplayMoney(money.amount, money.currency, rates);
    return [{
      id: memberId, name: member.user.name || member.user.email, invested: investments.total,
      cents: Math.round(Number(toCents.format(shown.amount)) * 100), currency: shown.currency,
      rateUnavailable: money.rateUnavailable || shown.rateUnavailable,
    }];
  }).sort((a, b) => b.invested - a.invested);
  if (!investors.length) return null;
  const cents = investors.reduce((sum, investor) => sum + investor.cents, 0);
  const names = investors.map(({ name }) => name);
  const content = <>
    <span>
      {ru ? "Кто сколько вложил" : "Who invested how much"}
      <span className={styles.people}>
        <span role="img" aria-label={names.join(", ")}>
          {names.slice(0, FACES).map((name, index) => <NameAvatar key={investors[index].id} name={name} />)}
        </span>
        {names.length > FACES && `+${names.length - FACES} `}{ru ? "за всё время" : "all time"}
      </span>
    </span>
    <b><Amount money={{ amount: String(cents / 100), currency: investors[0].currency, rateUnavailable: investors[0].rateUnavailable }} /></b>
  </>;
  const className = `${styles.card} ${styles.investors}`;
  return workspacePathIsAllowed(TEAM, access)
    ? <Link href={TEAM} className={className}>{content}</Link>
    : <div className={className}>{content}</div>;
}
